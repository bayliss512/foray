using System.Text.Json;
using System.Text.RegularExpressions;
using Foray.Core.Tiles;
using NetTopologySuite.Geometries;
using NetTopologySuite.Index.Strtree;
using NetTopologySuite.Operation.Distance;

namespace Foray.Core.Anywhere;

/// <summary>Fetches one tile of one Overture theme, or null if there's none.</summary>
public delegate Task<byte[]?> FetchTile(string theme, int z, int x, int y, CancellationToken cancel);

/// <summary>A square of zoom-14 tiles around a center tile.</summary>
public readonly record struct AreaKey(int X, int Y, int Radius)
{
    public const int Zoom = 14;

    public static (int X, int Y) TileOf(GeoPoint p)
    {
        int n = 1 << Zoom;
        double lat = Math.Clamp(p.Lat, -85, 85) * Math.PI / 180;
        return ((int)Math.Floor((p.Lon + 180) / 360 * n), (int)Math.Floor((1 - Math.Asinh(Math.Tan(lat)) / Math.PI) / 2 * n));
    }

    public bool Contains(GeoPoint p)
    {
        var (x, y) = TileOf(p);
        return Math.Abs(x - X) <= Radius && Math.Abs(y - Y) <= Radius;
    }

    /// <summary>The edge length of a tile at this latitude, in meters.</summary>
    public static double TileMeters(double lat) => 40_075_016 * Math.Cos(lat * Math.PI / 180) / (1 << Zoom);
}

/// <summary>A walkable network built on demand, with everything needed to plan and describe routes in it.</summary>
public sealed class Area
{
    public required AreaKey Key { get; init; }
    public required Graph Graph { get; init; }
    public required Places Places { get; init; }
    public LoopFinder Finder => _finder ??= new LoopFinder(Graph);
    public Describer Describer => _describer ??= new Describer(Graph, Places);
    public ParkingFinder Parking => _parking ??= new ParkingFinder(Graph, Places);
    public double Kilometers { get; init; }

    private LoopFinder? _finder;
    private Describer? _describer;
    private ParkingFinder? _parking;
}

/// <summary>
/// Builds Foray's routing graph for any area from Overture's ready-made tiles, by the same rules as
/// pipeline/build.py and pipeline/score.py. The pipeline's prebuilt graph is still used where it exists:
/// it comes from the full data, while tiles are clipped and rounded to about half a meter.
/// </summary>
public static class AreaBuilder
{
    public const int BaseZoom = 13;
    private static readonly HashSet<string> Paths = ["footway", "path", "cycleway", "track", "steps", "pedestrian", "bridleway"];
    private static readonly HashSet<string> Streets = ["residential", "living_street", "service", "unclassified"];
    private static readonly HashSet<string> Curbside = ["residential", "living_street", "unclassified", "tertiary", "secondary", "primary", "trunk"];
    private static readonly HashSet<string> Walks = ["footway", "cycleway", "path"];
    private static readonly HashSet<string> SkipSubclass = ["driveway", "parking_aisle", "drive_through"];
    private static readonly HashSet<string> NeverClasses = ["farmland", "farmyard", "orchard", "vineyard", "cemetery", "grave_yard", "industrial",
        "commercial", "retail", "construction", "aboriginal_land", "landfill", "quarry", "religious"];
    private static readonly HashSet<string> NeverSubtypes = ["golf", "military", "education", "medical"];
    private static readonly string[] WaterKinds = ["", "stream", "river", "lake", "pond", "reservoir", "oxbow", "lagoon"];
    private static readonly HashSet<string> SightPlaces = ["monument", "sculpture_statue", "sculpture_park", "botanical_garden", "street_art", "waterfall",
        "history_museum", "art_museum", "museum", "observatory", "nature_reserve", "wildlife_sanctuary", "science_museum", "childrens_museum", "zoo"];
    private static readonly HashSet<string> ClosedToVisitors = ["private", "permit", "no", "customers", "residents", "employees"];
    private const double Alongside = 20, MinNetwork = 5_000, SnapJoin = 3, MinSightConfidence = 0.75, NearPark = 60;

    private static readonly GeometryFactory Factory = new();

    public static async Task<Area?> Load(FetchTile fetch, AreaKey key, Weights weights, CancellationToken cancel)
    {
        var near = new List<(int X, int Y)>();
        for (int x = key.X - key.Radius; x <= key.X + key.Radius; x++)
            for (int y = key.Y - key.Radius; y <= key.Y + key.Radius; y++) near.Add((x, y));
        var coarse = near.Select(t => (X: t.X >> 1, Y: t.Y >> 1)).Distinct().ToList();

        async Task<(int X, int Y, byte[]? Data)> Get(string theme, int z, (int X, int Y) t) => (t.X, t.Y, await fetch(theme, z, t.X, t.Y, cancel));
        var ways = Task.WhenAll(near.Select(t => Get("transportation", AreaKey.Zoom, t)));
        var places = Task.WhenAll(near.Select(t => Get("places", AreaKey.Zoom, t)));
        var ground = Task.WhenAll(coarse.Select(t => Get("base", BaseZoom, t)));
        await Task.WhenAll(ways, places, ground);
        return await Task.Run(() => Build(key, weights, ways.Result, ground.Result, places.Result), cancel);
    }

    public static Area? Build(AreaKey key, Weights weights, IEnumerable<(int X, int Y, byte[]? Data)> transportation,
        IEnumerable<(int X, int Y, byte[]? Data)> baseTiles, IEnumerable<(int X, int Y, byte[]? Data)> placeTiles)
    {
        var center = Frame.TileCenter(AreaKey.Zoom, key.X, key.Y);
        var frame = new Frame(center);

        // Ways -----------------------------------------------------------------------------------------
        var pieces = new Dictionary<string, (TileFeature Feature, List<List<Coordinate>> Lines)>();
        var connectors = new Dictionary<string, Coordinate>();
        var curbs = new List<Geometry>();
        var walks = new List<Geometry>();
        foreach (var (tx, ty, data) in transportation)
        {
            if (data is null) continue;
            var layers = VectorTile.Read(data, new HashSet<string> { "segment", "connector" });
            if (layers.TryGetValue("connector", out var cs))
                foreach (var c in cs.Features)
                    if (c.Text("id") is { } id && c.Parts is [[var p, ..], ..])
                        connectors.TryAdd(id, frame.FromTile(AreaKey.Zoom, tx, ty, cs.Extent, p.X, p.Y));
            if (!layers.TryGetValue("segment", out var segments)) continue;
            foreach (var s in segments.Features)
            {
                if (s.Type != ShapeType.Line || s.Text("subtype") != "road" || s.Text("class") is not { } klass) continue;
                if (Curbside.Contains(klass) || Walks.Contains(klass))
                    foreach (var part in s.Parts)
                        if (part.Count >= 2)
                            (Curbside.Contains(klass) ? curbs : walks).Add(Factory.CreateLineString([.. part.Select(p => frame.FromTile(AreaKey.Zoom, tx, ty, segments.Extent, p.X, p.Y))]));
                if (!(Paths.Contains(klass) || Streets.Contains(klass)) || SkipSubclass.Contains(s.Text("subclass") ?? "") || s.Text("id") is not { } sid) continue;
                if (!pieces.TryGetValue(sid, out var entry)) pieces[sid] = entry = (s, []);
                foreach (var part in s.Parts)
                    foreach (var clipped in Clip(part, segments.Extent))
                        entry.Lines.Add([.. clipped.Select(p => frame.FromTile(AreaKey.Zoom, tx, ty, segments.Extent, p.X, p.Y))]);
            }
        }

        var edges = new List<Way>();
        foreach (var (id, (feature, lines)) in pieces)
        {
            var stops = Stops(feature.Text("connectors"));
            var closed = Access.Closed(feature.Text("access_restrictions"));
            string? name = feature.Text("@name") ?? Primary(feature.Text("names"));
            foreach (var chain in Chain(lines))
                edges.AddRange(Split(chain, stops, connectors, closed, feature.Text("class")!, feature.Text("subclass"), name));
        }
        edges = MainNetworks(edges);
        if (edges.Count == 0) return null;

        // Ground ---------------------------------------------------------------------------------------
        var g = new Ground(frame, baseTiles, placeTiles);

        // Samples every ~25 m, as in pipeline/build.py.
        var sampleOwner = new List<int>();
        var samples = new List<Coordinate>();
        var count = new int[edges.Count];
        for (int i = 0; i < edges.Count; i++)
        {
            var line = edges[i].Line;
            int n = Math.Max(1, (int)Math.Ceiling(line.Length / weights.SampleEvery));
            count[i] = n;
            var indexed = new NetTopologySuite.LinearReferencing.LengthIndexedLine(line);
            for (int k = 0; k < n; k++)
            {
                samples.Add(indexed.ExtractPoint((k + 0.5) / n * line.Length));
                sampleOwner.Add(i);
            }
        }

        var curbIndex = new Near(curbs);
        var walkIndex = new Near(walks);
        int total = samples.Count;
        var byStreet = new bool[total];
        var byWalk = new bool[total];
        var facts = new Facts[total];
        Parallel.For(0, total, i =>
        {
            var p = samples[i];
            byStreet[i] = curbIndex.Within(p, Alongside);
            byWalk[i] = walkIndex.Within(p, Alongside);
            bool park = g.Parks.Within(p, 0);
            facts[i] = new Facts(
                Eligible: park && !g.Never.Within(p, 0),
                WoodClose: g.Wood.Within(p, weights.MushroomWoodWithin),
                WoodNear: g.Wood.Within(p, weights.BerryWoodWithin),
                OpenNear: g.Open.Within(p, weights.BerryOpenWithin),
                Scrub: g.Scrub.Within(p, weights.BerryOpenWithin),
                Stream: g.Damp.Within(p, weights.MushroomWaterWithin),
                Water: g.Water.Within(p, weights.ScenicWaterWithin),
                Park: park,
                Sight: g.Sights.Within(p, weights.SightWithin));
        });

        // Per edge: kind, scores and flags.
        var share = new double[edges.Count, 2];
        var mean = new double[edges.Count, 3];
        var flagShare = new double[edges.Count, 4];
        var kind = new WayKind[edges.Count];
        for (int i = 0; i < total; i++)
        {
            int e = sampleOwner[i];
            share[e, 0] += byStreet[i] ? 1 : 0;
            share[e, 1] += byWalk[i] ? 1 : 0;
        }
        for (int e = 0; e < edges.Count; e++)
        {
            var w = edges[e];
            if (Paths.Contains(w.Class))
            {
                // Most city sidewalks are mapped as plain footways, so judge them by the street beside them.
                bool curbside = w.Subclass is "sidewalk" or "crosswalk" || (w.Class is "footway" or "steps" && share[e, 0] / count[e] >= 0.6);
                kind[e] = curbside ? WayKind.Sidewalk : WayKind.Trail;
            }
            else kind[e] = share[e, 1] / count[e] >= 0.6 ? WayKind.Street : WayKind.BareStreet;
        }
        for (int i = 0; i < total; i++)
        {
            int e = sampleOwner[i];
            var f = facts[i];
            var (m, b, s) = weights.Combine(f.Eligible, f.WoodClose, f.WoodNear, f.OpenNear, f.Scrub, f.Stream, f.Water, f.Park, kind[e] == WayKind.Trail, f.Sight);
            mean[e, 0] += m; mean[e, 1] += b; mean[e, 2] += s;
            flagShare[e, 0] += f.WoodClose ? 1 : 0;
            flagShare[e, 1] += f.WoodNear && f.OpenNear ? 1 : 0;
            flagShare[e, 2] += f.Stream ? 1 : 0;
            flagShare[e, 3] += f.Eligible ? 1 : 0;
        }

        // Names, and what each edge is in or near, for the explanations.
        var names = new List<string>();
        var number = new Dictionary<string, ushort>();
        ushort Name(string? n)
        {
            if (string.IsNullOrEmpty(n)) return Graph.NoName;
            if (number.TryGetValue(n, out var i)) return i;
            if (names.Count >= Graph.NoName - 1) return Graph.NoName;
            names.Add(n);
            return number[n] = (ushort)(names.Count - 1);
        }

        var nodeIds = new Dictionary<string, int>();
        var nodeAt = new List<Coordinate>();
        int Node(string id, Coordinate at)
        {
            if (!nodeIds.TryGetValue(id, out int n)) { nodeIds[id] = n = nodeAt.Count; nodeAt.Add(at); }
            return n;
        }

        int edgeCount = edges.Count;
        var from = new int[edgeCount];
        var to = new int[edgeCount];
        var length = new float[edgeCount];
        var shapeStart = new int[edgeCount + 1];
        var shape = new List<GeoPoint>();
        var way = new ushort[edgeCount];
        var park = new ushort[edgeCount];
        var water = new ushort[edgeCount];
        var waterDistance = new byte[edgeCount];
        var waterKind = new byte[edgeCount];
        var around = new Surroundings[edgeCount];
        float[][] score = [new float[edgeCount], new float[edgeCount], new float[edgeCount]];
        for (int e = 0; e < edgeCount; e++)
        {
            var w = edges[e];
            var coords = w.Line.Coordinates;
            from[e] = Node(w.A, coords[0]);
            to[e] = Node(w.B, coords[^1]);
            length[e] = (float)w.Line.Length;
            shapeStart[e] = shape.Count;
            shape.AddRange(coords.Select(frame.ToGeo));
            way[e] = Name(w.Name);
            var middle = new NetTopologySuite.LinearReferencing.LengthIndexedLine(w.Line).ExtractPoint(w.Line.Length / 2);
            park[e] = Name(g.Parks.Nearest(middle, 5)?.Label);
            if (g.Water.Nearest(middle, 250) is { } wet)
            {
                water[e] = Name(wet.Label);
                waterDistance[e] = (byte)Math.Min(255, Math.Round(wet.Distance));
                waterKind[e] = (byte)Math.Max(0, Array.IndexOf(WaterKinds, wet.Kind ?? ""));
            }
            else waterDistance[e] = 255;
            for (int m = 0; m < 3; m++) score[m][e] = (float)(Math.Round(Math.Clamp(mean[e, m] / count[e], 0, 1) * 255) / 255);
            around[e] = (flagShare[e, 0] / count[e] >= 0.5 ? Surroundings.Woods : 0) | (flagShare[e, 1] / count[e] >= 0.5 ? Surroundings.WoodEdge : 0)
                | (flagShare[e, 2] / count[e] >= 0.5 ? Surroundings.NearStream : 0) | (flagShare[e, 3] / count[e] >= 0.5 ? Surroundings.Eligible : 0)
                | (w.Class is "residential" or "living_street" ? Surroundings.Residential : 0);
        }
        shapeStart[edgeCount] = shape.Count;

        var graph = new Graph
        {
            X = [.. nodeAt.Select(c => (float)c.X)], Y = [.. nodeAt.Select(c => (float)c.Y)], From = from, To = to, Length = length,
            ShapeStart = shapeStart, Shape = [.. shape], Way = way, Park = park, Water = water, WaterDistance = waterDistance, WaterKind = waterKind,
            Kind = kind, Around = around, Score = score, Names = [.. names], Origin = center,
        }.Index();

        return new Area { Key = key, Graph = graph, Places = g.Places(), Kilometers = length.Sum(l => (double)l) / 1000 };
    }

    private readonly record struct Facts(bool Eligible, bool WoodClose, bool WoodNear, bool OpenNear, bool Scrub, bool Stream, bool Water, bool Park, bool Sight);

    private sealed record Way(string A, string B, LineString Line, string Class, string? Subclass, string? Name);

    /// <summary>Connector ids and where along the whole segment they sit, from 0 to 1.</summary>
    private static List<(string Id, double At)> Stops(string? json)
    {
        var stops = new List<(string, double)>();
        if (string.IsNullOrEmpty(json)) return stops;
        using var doc = JsonDocument.Parse(json);
        foreach (var c in doc.RootElement.EnumerateArray())
            if (c.TryGetProperty("connector_id", out var id) && c.TryGetProperty("at", out var at))
                stops.Add((id.GetString()!, at.GetDouble()));
        return [.. stops.Distinct().OrderBy(s => s.Item2)];
    }

    private static string? Primary(string? names)
    {
        if (string.IsNullOrEmpty(names)) return null;
        using var doc = JsonDocument.Parse(names);
        return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("primary", out var p) ? p.GetString() : null;
    }

    /// <summary>Cut a line to the tile's own square, dropping the buffer it shares with its neighbors.</summary>
    internal static List<List<(double X, double Y)>> Clip(List<(int X, int Y)> line, int extent)
    {
        var parts = new List<List<(double, double)>>();
        List<(double X, double Y)>? current = null;
        for (int i = 1; i < line.Count; i++)
        {
            double x0 = line[i - 1].X, y0 = line[i - 1].Y, x1 = line[i].X, y1 = line[i].Y;
            double t0 = 0, t1 = 1, dx = x1 - x0, dy = y1 - y0;
            bool keep = true;
            foreach (var (p, q) in new[] { (-dx, x0), (dx, extent - x0), (-dy, y0), (dy, extent - y0) })
            {
                if (p == 0) { if (q < 0) { keep = false; break; } continue; }
                double r = q / p;
                if (p < 0) { if (r > t1) { keep = false; break; } if (r > t0) t0 = r; }
                else { if (r < t0) { keep = false; break; } if (r < t1) t1 = r; }
            }
            if (!keep || t1 - t0 <= 0) { current = null; continue; }
            var a = (x0 + t0 * dx, y0 + t0 * dy);
            var b = (x0 + t1 * dx, y0 + t1 * dy);
            if (current is null || current[^1] != a) parts.Add(current = [a]);
            current.Add(b);
            if (t1 < 1) current = null;
        }
        return parts;
    }

    /// <summary>Join the pieces of one segment that were cut apart at tile edges.</summary>
    private static List<List<Coordinate>> Chain(List<List<Coordinate>> pieces)
    {
        var left = pieces.Where(p => p.Count >= 2).ToList();
        var chains = new List<List<Coordinate>>();
        while (left.Count > 0)
        {
            var chain = new List<Coordinate>(left[^1]);
            left.RemoveAt(left.Count - 1);
            for (bool grew = true; grew;)
            {
                grew = false;
                for (int i = 0; i < left.Count; i++)
                {
                    var p = left[i];
                    if (p[0].Distance(chain[^1]) <= SnapJoin) chain.AddRange(p.Skip(1));
                    else if (p[^1].Distance(chain[0]) <= SnapJoin) chain.InsertRange(0, p.Take(p.Count - 1));
                    else continue;
                    left.RemoveAt(i);
                    grew = true;
                    break;
                }
            }
            chains.Add(chain);
        }
        return chains;
    }

    /// <summary>Split a joined segment at its connectors, leaving out closed stretches and loose ends cut off at the area's edge.</summary>
    private static IEnumerable<Way> Split(List<Coordinate> chain, List<(string Id, double At)> stops, Dictionary<string, Coordinate> connectors,
        List<(double From, double To)> closed, string klass, string? subclass, string? name)
    {
        var line = Factory.CreateLineString([.. chain]);
        var indexed = new NetTopologySuite.LinearReferencing.LengthIndexedLine(line);
        var located = new List<(string Id, double At, double Along)>();
        foreach (var (id, at) in stops)
        {
            if (!connectors.TryGetValue(id, out var point)) continue;
            double along = indexed.Project(point);
            if (indexed.ExtractPoint(along).Distance(point) <= SnapJoin) located.Add((id, at, along));
        }
        located.Sort((a, b) => a.Along.CompareTo(b.Along));
        for (int i = 1; i < located.Count; i++)
        {
            var (a, b) = (located[i - 1], located[i]);
            if (b.Along - a.Along < 0.05 || a.Id == b.Id) continue;
            if (Access.IsClosed(Math.Min(a.At, b.At), Math.Max(a.At, b.At), closed)) continue;
            if (indexed.ExtractLine(a.Along, b.Along) is not LineString piece || piece.NumPoints < 2) continue;
            yield return new Way(a.Id, b.Id, piece, klass, subclass, name);
        }
    }

    /// <summary>Keep networks big enough to walk in, so nobody starts on a stranded scrap of path.</summary>
    private static List<Way> MainNetworks(List<Way> edges)
    {
        var parent = new Dictionary<string, string>();
        string Find(string x)
        {
            parent.TryAdd(x, x);
            while (parent[x] != x)
            {
                parent[x] = parent[parent[x]];
                x = parent[x];
            }
            return x;
        }
        foreach (var e in edges) parent[Find(e.A)] = Find(e.B);
        var size = new Dictionary<string, double>();
        foreach (var e in edges) size[Find(e.A)] = size.GetValueOrDefault(Find(e.A)) + e.Line.Length;
        return [.. edges.Where(e => size[Find(e.A)] >= MinNetwork)];
    }

    /// <summary>Local meters around the area's center. The same flat projection as Graph.Project.</summary>
    internal sealed class Frame(GeoPoint origin)
    {
        private const double MetersPerDegree = 111_320;
        private readonly double _cos = Math.Cos(origin.Lat * Math.PI / 180);

        public static GeoPoint TileCenter(int z, int x, int y) => Geo(z, x + 0.5, y + 0.5);

        public static GeoPoint Geo(int z, double x, double y)
        {
            double n = 1 << z;
            return new GeoPoint(Math.Atan(Math.Sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, x / n * 360 - 180);
        }

        public Coordinate FromTile(int z, int tx, int ty, int extent, double px, double py) => ToMeters(Geo(z, tx + px / extent, ty + py / extent));
        public Coordinate ToMeters(GeoPoint p) => new((p.Lon - origin.Lon) * MetersPerDegree * _cos, (p.Lat - origin.Lat) * MetersPerDegree);
        public GeoPoint ToGeo(Coordinate c) => new(Math.Round(origin.Lat + c.Y / MetersPerDegree, 7), Math.Round(origin.Lon + c.X / MetersPerDegree / _cos, 7));
    }

    /// <summary>Shapes with optional labels, answering "is any within this distance?" and "which is nearest?".</summary>
    internal sealed class Near
    {
        private readonly STRtree<(Geometry Shape, int Index)> _tree = new();
        private readonly List<(string? Label, string? Kind)> _labels = [];
        private readonly bool _empty;

        public Near(IEnumerable<Geometry> shapes, IEnumerable<(string?, string?)>? labels = null)
        {
            var list = shapes.ToList();
            var named = labels?.ToList();
            for (int i = 0; i < list.Count; i++)
            {
                if (list[i].IsEmpty) continue;
                _tree.Insert(list[i].EnvelopeInternal, (list[i], _labels.Count));
                _labels.Add(named?[i] ?? (null, null));
            }
            _empty = _labels.Count == 0;
            if (!_empty) _tree.Build();
        }

        public bool Within(Coordinate p, double distance)
        {
            if (_empty) return false;
            var box = new Envelope(p.X - distance, p.X + distance, p.Y - distance, p.Y + distance);
            var point = Factory.CreatePoint(p);
            foreach (var (shape, _) in _tree.Query(box))
                if (distance == 0 ? shape.Intersects(point) : DistanceOp.IsWithinDistance(shape, point, distance)) return true;
            return false;
        }

        public (string? Label, string? Kind, double Distance)? Nearest(Coordinate p, double reach)
        {
            if (_empty) return null;
            var box = new Envelope(p.X - reach, p.X + reach, p.Y - reach, p.Y + reach);
            var point = Factory.CreatePoint(p);
            (string?, string?, double)? best = null;
            foreach (var (shape, index) in _tree.Query(box))
            {
                double d = shape.Distance(point);
                if (d <= reach && (best is null || d < best.Value.Item3)) best = (_labels[index].Label, _labels[index].Kind, d);
            }
            return best;
        }
    }

    /// <summary>Everything about the ground that scoring and descriptions need, from the base and places tiles.</summary>
    private sealed class Ground
    {
        public Near Wood { get; }
        public Near Open { get; }
        public Near Scrub { get; }
        public Near Damp { get; }
        public Near Water { get; }
        public Near Parks { get; }
        public Near Never { get; }
        public Near Sights { get; }

        private readonly Frame _frame;
        private readonly List<PlaceEntry> _sights = [], _stops = [], _parking = [];
        private readonly List<(string Name, Geometry Shape)> _parkShapes = [];
        private readonly List<(string Name, string Website, Coordinate At)> _sites = [];

        public Ground(Frame frame, IEnumerable<(int X, int Y, byte[]? Data)> baseTiles, IEnumerable<(int X, int Y, byte[]? Data)> placeTiles)
        {
            _frame = frame;
            var wood = new List<Geometry>();
            var open = new List<Geometry>();
            var scrub = new List<Geometry>();
            var damp = new List<Geometry>();
            var water = new List<(Geometry, (string?, string?))>();
            var parks = new List<(Geometry, (string?, string?))>();
            var never = new List<Geometry>();
            var sights = new List<Geometry>();
            var parkingRaw = new List<(Coordinate At, string? Name, string? Access, string? Fee, string? Style)>();

            foreach (var (tx, ty, data) in baseTiles)
            {
                if (data is null) continue;
                var layers = VectorTile.Read(data, new HashSet<string> { "land", "land_cover", "land_use", "water", "infrastructure" });
                IEnumerable<(TileFeature F, Geometry G)> Shapes(string layer, Func<TileFeature, bool> test, bool areasOnly = true) =>
                    layers.TryGetValue(layer, out var l)
                        ? l.Features.Where(f => (!areasOnly || f.Type == ShapeType.Polygon) && f.Type != ShapeType.Unknown && test(f))
                            .Select(f => (f, Shape(f, tx, ty, l.Extent))).Where(x => x.Item2 is { IsEmpty: false })!
                        : [];
                bool Sub(TileFeature f, params string[] kinds) => kinds.Contains(f.Text("subtype"));
                bool Class(TileFeature f, params string[] kinds) => kinds.Contains(f.Text("class"));
                // Overture ships land cover once per zoom band. Only the detailed band counts.
                bool Detailed(TileFeature f) => f.Text("cartography") is not { } c || c.Contains("\"min_zoom\":8");

                wood.AddRange(Shapes("land_cover", f => Sub(f, "forest") && Detailed(f)).Select(x => x.G));
                wood.AddRange(Shapes("land", f => Sub(f, "forest")).Select(x => x.G));
                open.AddRange(Shapes("land_cover", f => Sub(f, "shrub", "grass") && Detailed(f)).Select(x => x.G));
                open.AddRange(Shapes("land", f => Sub(f, "shrub", "grass")).Select(x => x.G));
                scrub.AddRange(Shapes("land", f => Sub(f, "shrub")).Select(x => x.G));
                damp.AddRange(Shapes("water", f => Class(f, "stream", "river", "oxbow"), areasOnly: false).Select(x => x.G));
                damp.AddRange(Shapes("land", f => Sub(f, "wetland")).Select(x => x.G));
                water.AddRange(Shapes("water", f => Class(f, WaterKinds[1..]), areasOnly: false).Select(x => (x.G, (Label(x.F), x.F.Text("class")))));
                foreach (var (f, shape) in Shapes("land_use", Eligible))
                {
                    parks.Add((shape, (Label(f), f.Text("class"))));
                    if (Label(f) is { } n) _parkShapes.Add((n, shape));
                }
                never.AddRange(Shapes("land_use", f => NeverClasses.Contains(f.Text("class") ?? "") || NeverSubtypes.Contains(f.Text("subtype") ?? "")).Select(x => x.G));

                foreach (var (f, shape) in Shapes("infrastructure", _ => true, areasOnly: false))
                {
                    string? klass = f.Text("class");
                    var at = shape.Centroid.Coordinate;
                    if (klass is "viewpoint" or "artwork" || (f.Text("subtype") == "tower" && klass == "observation"))
                    {
                        sights.Add(Factory.CreatePoint(at));
                        _sights.Add(Entry(Label(f), klass!, at));
                    }
                    else if (klass is "toilets" or "drinking_water") _stops.Add(Entry(Label(f), klass, at, []));
                    else if (klass == "parking")
                    {
                        var tags = Json(f.Text("source_tags"));
                        parkingRaw.Add((at, Label(f), tags.GetValueOrDefault("access"), tags.GetValueOrDefault("fee"), tags.GetValueOrDefault("parking")));
                    }
                }
            }

            foreach (var (tx, ty, data) in placeTiles)
            {
                if (data is null) continue;
                var layers = VectorTile.Read(data, new HashSet<string> { "place" });
                if (!layers.TryGetValue("place", out var l)) continue;
                foreach (var f in l.Features)
                {
                    if (f.Type != ShapeType.Point || Label(f) is not { } name || f.Parts is not [[var p, ..], ..]) continue;
                    if (f.Text("operating_status") is { } status && status != "open") continue;
                    var at = frame.FromTile(AreaKey.Zoom, tx, ty, l.Extent, p.X, p.Y);
                    double confidence = f.Number("confidence") ?? 0;
                    var (primary, hierarchy) = Taxonomy(f);
                    string? website = FirstText(f.Text("websites"))?.StartsWith("http") == true ? FirstText(f.Text("websites")) : null;
                    if (website is not null) _sites.Add((name, website, at));
                    if (primary is not null && SightPlaces.Contains(primary) && confidence >= MinSightConfidence)
                    {
                        sights.Add(Factory.CreatePoint(at));
                        _sights.Add(Entry(name, primary, at));
                    }
                    string? business = primary switch
                    {
                        "coffee_shop" or "cafe" or "tea_room" => "coffee",
                        "ice_cream_shop" or "frozen_yogurt_shop" or "bakery" or "donut_shop" => "treats",
                        "grocery_store" or "convenience_store" or "supermarket" => "groceries",
                        "brewery" or "sandwich_shop" => "food",
                        _ => hierarchy.Contains("restaurant") ? "food" : null,
                    };
                    if (business is not null && confidence >= 0.9)
                        _stops.Add(Entry(name, business, at, Contact(f, website, primary)));
                }
            }

            Wood = new Near(wood);
            Open = new Near(open);
            Scrub = new Near(scrub);
            Damp = new Near(damp);
            Water = new Near(water.Select(w => w.Item1), water.Select(w => w.Item2));
            Parks = new Near(parks.Select(p => p.Item1), parks.Select(p => p.Item2));
            Never = new Near(never);
            Sights = new Near(sights);

            // Lots a visitor can probably use: tagged open to the public, or untagged but at a park. As in pipeline/places.py.
            foreach (var lot in parkingRaw)
            {
                if (ClosedToVisitors.Contains(lot.Access ?? "") || lot.Style is "multi-storey" or "underground") continue;
                bool open_ = lot.Access is "yes" or "permissive" or "public";
                if (!open_ && !Parks.Within(lot.At, NearPark)) continue;
                var details = new Dictionary<string, string> { ["access"] = open_ ? "Open to the public" : "Beside a park; access isn't tagged" };
                if (lot.Fee is { } fee) details["fee"] = fee == "no" ? "Free" : "Paid";
                if (lot.Style is "street_side" or "lane") details["style"] = "Street parking";
                _parking.Add(Entry(lot.Name, "parking", lot.At, details));
            }
        }

        public Places Places()
        {
            static string Norm(string s) => Regex.Replace(s.ToLowerInvariant(), "[^a-z ]", "").Trim();
            var websites = new Dictionary<string, string>();
            foreach (var (name, shape) in _parkShapes.OrderByDescending(p => p.Shape.Area))
                foreach (var site in _sites)
                    if (Norm(site.Name) == Norm(name) && shape.IsWithinDistance(Factory.CreatePoint(site.At), 150))
                        websites.TryAdd(name, site.Website);
            var noStarts = new Dictionary<string, PlaceEntry[]> { ["mushrooms"] = [], ["berries"] = [], ["scenic"] = [] };
            return new Places([], [.. _sights.DistinctBy(s => (s.Name, Math.Round(s.Lat, 4), Math.Round(s.Lon, 4)))],
                [.. _stops.DistinctBy(s => (s.Name, s.Kind, Math.Round(s.Lat, 4), Math.Round(s.Lon, 4)))], websites, noStarts)
            { Parking = [.. _parking.DistinctBy(p => (Math.Round(p.Lat, 4), Math.Round(p.Lon, 4)))] };
        }

        private PlaceEntry Entry(string? name, string kind, Coordinate at, Dictionary<string, string>? details = null)
        {
            var g = _frame.ToGeo(at);
            return new PlaceEntry(name, kind, Math.Round(g.Lat, 6), Math.Round(g.Lon, 6), 0, details);
        }

        private Geometry Shape(TileFeature f, int tx, int ty, int extent)
        {
            Coordinate[] Ring(List<(int X, int Y)> r) => [.. r.Select(p => _frame.FromTile(BaseZoom, tx, ty, extent, p.X, p.Y))];
            switch (f.Type)
            {
                case ShapeType.Point:
                    return f.Parts is [[var p, ..], ..] ? Factory.CreatePoint(_frame.FromTile(BaseZoom, tx, ty, extent, p.X, p.Y)) : Polygon.Empty;
                case ShapeType.Line:
                    var lines = f.Parts.Where(r => r.Count >= 2).Select(r => Factory.CreateLineString(Ring(r))).ToArray();
                    return lines.Length == 1 ? lines[0] : Factory.CreateMultiLineString(lines);
                default:
                    var polygons = new List<Polygon>();
                    LinearRing? shell = null;
                    var holes = new List<LinearRing>();
                    void Close() { if (shell is not null) polygons.Add(Factory.CreatePolygon(shell, [.. holes])); shell = null; holes.Clear(); }
                    foreach (var r in f.Parts)
                    {
                        if (r.Count < 4) continue;
                        var ring = Factory.CreateLinearRing(Ring(r));
                        if (VectorTile.Area(r) > 0) { Close(); shell = ring; }
                        else if (shell is not null) holes.Add(ring);
                    }
                    Close();
                    Geometry shape = polygons.Count == 1 ? polygons[0] : Factory.CreateMultiPolygon([.. polygons]);
                    return shape.IsValid ? shape : shape.Buffer(0);
            }
        }

        // Marine sanctuaries and reserves are named protected areas, but they're open water, not land to walk.
        private static bool Eligible(TileFeature f) =>
            Label(f)?.Contains("marine", StringComparison.OrdinalIgnoreCase) != true
            && ((f.Text("subtype") == "park" && f.Text("class") == "park") || f.Text("class") == "recreation_ground"
                || (f.Text("subtype") == "protected" && f.Text("class") != "aboriginal_land" && Label(f) is not null));

        private static string? Label(TileFeature f) => f.Text("@name") ?? Primary(f.Text("names"));

        private static (string? Primary, List<string> Hierarchy) Taxonomy(TileFeature f)
        {
            if (f.Text("taxonomy") is not { Length: > 0 } json) return (f.Text("basic_category"), []);
            using var doc = JsonDocument.Parse(json);
            var r = doc.RootElement;
            string? primary = r.TryGetProperty("primary", out var p) ? p.GetString() : null;
            var hierarchy = r.TryGetProperty("hierarchy", out var h) && h.ValueKind == JsonValueKind.Array
                ? h.EnumerateArray().Select(x => x.GetString() ?? "").ToList() : [];
            return (primary, hierarchy);
        }

        private static Dictionary<string, string> Json(string? json)
        {
            var found = new Dictionary<string, string>();
            if (string.IsNullOrEmpty(json)) return found;
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
                foreach (var p in doc.RootElement.EnumerateObject())
                    if (p.Value.ValueKind == JsonValueKind.String) found[p.Name] = p.Value.GetString()!;
            return found;
        }

        private static string? FirstText(string? json)
        {
            if (string.IsNullOrEmpty(json)) return null;
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0 && doc.RootElement[0].ValueKind == JsonValueKind.String
                ? doc.RootElement[0].GetString() : null;
        }

        /// <summary>Only what's known, so the app never shows an empty field. As in pipeline/places.py.</summary>
        private static Dictionary<string, string> Contact(TileFeature f, string? website, string? category)
        {
            var found = new Dictionary<string, string>();
            if (f.Text("addresses") is { Length: > 0 } json)
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.ValueKind == JsonValueKind.Array && doc.RootElement.GetArrayLength() > 0)
                {
                    var a = doc.RootElement[0];
                    string? Part(string name) => a.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
                    var address = string.Join(", ", new[] { Part("freeform"), Part("locality") }.Where(s => !string.IsNullOrEmpty(s)));
                    if (address.Length > 0) found["address"] = address;
                }
            }
            if (FirstText(f.Text("phones")) is { } phone) found["phone"] = phone;
            if (website is not null) found["website"] = website;
            if (category is not null) found["category"] = category.Replace('_', ' ');
            return found;
        }
    }
}
