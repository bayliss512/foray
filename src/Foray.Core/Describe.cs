using System.Globalization;
using System.Text.Json;
using System.Xml.Linq;

namespace Foray.Core;

public sealed record PlaceEntry(string? Name, string Kind, double Lat, double Lon, double Value = 0, Dictionary<string, string>? Details = null);

public sealed record Places(PlaceEntry[] Search, PlaceEntry[] Sights, PlaceEntry[] Stops,
    Dictionary<string, string> Websites, Dictionary<string, PlaceEntry[]> Starts)
{
    public PlaceEntry[] Parking { get; init; } = [];

    public static Places Load(string path) =>
        JsonSerializer.Deserialize<Places>(File.ReadAllText(path), JsonSerializerOptions.Web)!;
}

/// <summary>Something worth noticing on a route, with the reason it was picked.</summary>
public sealed record Spot(string Title, string Reason, string Kind, double Lat, double Lon, double At, double Length, string? Park, string? Website);

/// <summary>A place to eat, refill or rest close to a route.</summary>
/// <param name="At">How far along the route it is nearest, in meters.</param>
/// <param name="Off">How far off the route it is, in meters.</param>
public sealed record Stop(string? Name, string Kind, double Lat, double Lon, double At, double Off, Dictionary<string, string>? Details);

public sealed record Leg(string Name, double Length);

public sealed record Description(
    double Length, double TrailShare, double SidewalkShare, double StreetShare, double BareLength, double RepeatedShare,
    double HabitatLength, bool IsLoop, string Shape, IReadOnlyList<Spot> Spots, IReadOnlyList<Stop> Stops,
    IReadOnlyList<Leg> Legs, IReadOnlyList<string> Parks, IReadOnlyList<GeoPoint> Line);

/// <summary>Turns a route into facts and plain-language reasons.</summary>
public sealed class Describer(Graph graph, Places places)
{
    private const float GoodMushrooms = 0.6f, GoodBerries = 0.5f;
    private const double SightReach = 120, StopReach = 250, LongestSpot = 600, SpotGap = 250;

    public static float Good(Mode mode) => mode == Mode.Berries ? GoodBerries : GoodMushrooms;

    public Description Describe(Route route, Mode mode)
    {
        double Sum(Func<int, bool> where) => route.Edges.Where(where).Sum(e => graph.Length[e]);
        double Share(WayKind kind) => Sum(e => graph.Kind[e] == kind) / route.Length;

        var line = Line(route);
        var spots = mode == Mode.Scenic ? Sights(route, line) : Habitat(route, mode);
        double habitat = mode == Mode.Scenic ? 0
            : route.Edges.Distinct().Where(e => graph.Score[(int)mode][e] >= Good(mode)).Sum(e => graph.Length[e]);
        var parks = route.Edges.Where(e => graph.Park[e] != Graph.NoName).GroupBy(e => graph.Park[e])
            .Select(g => (Name: graph.Names[g.Key], Length: g.Sum(e => graph.Length[e]))).Where(p => p.Length >= 100)
            .OrderByDescending(p => p.Length).Select(p => p.Name).Take(5).ToList();

        return new Description(route.Length, Share(WayKind.Trail), Share(WayKind.Sidewalk), Share(WayKind.Street),
            route.Bare, route.Repeated, habitat, route.IsLoop,
            route.IsLoop ? "loop" : route.Nodes[0] == route.Nodes[^1] ? "out-and-back" : "one-way", spots, Stops(line), Legs(route), parks, line);
    }

    private List<GeoPoint> Line(Route route)
    {
        var line = new List<GeoPoint>();
        for (int i = 0; i < route.Edges.Count; i++)
        {
            int e = route.Edges[i];
            var shape = graph.Shape.AsSpan(graph.ShapeStart[e], graph.ShapeStart[e + 1] - graph.ShapeStart[e]).ToArray();
            if (graph.From[e] != route.Nodes[i]) Array.Reverse(shape);
            foreach (var p in shape)
                if (line.Count == 0 || line[^1] != p) line.Add(p);
        }
        return line;
    }

    /// <summary>Stretches of good habitat, best first choice, returned in walking order.</summary>
    private List<Spot> Habitat(Route route, Mode mode)
    {
        var score = graph.Score[(int)mode];
        var runs = new List<(int Start, int End, double At, double Length)>();
        var seen = new HashSet<int>();
        double along = 0, begin = 0, gap = 0, good = 0;
        int first = -1, last = -1;
        void Close()
        {
            if (first >= 0 && good >= 60) runs.Add((first, last, begin + good / 2, good));
            first = -1; good = 0; gap = 0;
        }
        for (int i = 0; i < route.Edges.Count; i++)
        {
            int e = route.Edges[i];
            float length = graph.Length[e];
            if (seen.Add(e) && score[e] >= Good(mode))
            {
                if (first >= 0 && (good + length > LongestSpot || graph.Park[e] != graph.Park[route.Edges[first]])) Close();
                if (first < 0) { first = i; begin = along; }
                last = i; good += length; gap = 0;
            }
            else if (first >= 0 && (gap += length) > 60) Close();
            along += length;
        }
        Close();

        double Worth((int Start, int End, double At, double Length) r) =>
            Enumerable.Range(r.Start, r.End - r.Start + 1).Sum(i => score[route.Edges[i]] * graph.Length[route.Edges[i]]);
        return [.. runs.OrderByDescending(Worth).Take(6).OrderBy(r => r.Start).Select(r => HabitatSpot(route, mode, r))];
    }

    private Spot HabitatSpot(Route route, Mode mode, (int Start, int End, double At, double Length) run)
    {
        var edges = Enumerable.Range(run.Start, run.End - run.Start + 1).Select(i => route.Edges[i]).ToList();
        int middle = edges[edges.Count / 2];
        var at = graph.Shape[(graph.ShapeStart[middle] + graph.ShapeStart[middle + 1] - 1) / 2];
        int wettest = edges.MinBy(e => graph.WaterDistance[e]);
        string? park = graph.Name(graph.Park[middle]);

        bool mushrooms = mode == Mode.Mushrooms;
        string title = mushrooms ? "Damp woods" : "Woodland edge";
        string reason = mushrooms ? "Woods near a stream or wetland" : "Woods meet shrub or grass here";
        if (graph.WaterDistance[wettest] <= 100)
        {
            string water = WaterName(wettest);
            title += $" by {water}";
            string distance = Feet(graph.WaterDistance[wettest]);
            reason = mushrooms ? $"Woods within {distance} of the water" : $"{reason}, {distance} from the water";
        }
        return new Spot(title, reason, mushrooms ? "mushrooms" : "berries", at.Lat, at.Lon, run.At, run.Length,
            park, park is null ? null : places.Websites.GetValueOrDefault(park));
    }

    private string WaterName(int e)
    {
        string[] kinds = ["water", "a stream", "a river", "a lake", "a pond", "a reservoir", "an oxbow lake", "a lagoon"];
        return graph.Name(graph.Water[e]) ?? kinds[Math.Min(graph.WaterKind[e], kinds.Length - 1)];
    }

    /// <summary>Rounded to 50 feet, because the map isn't more exact than that.</summary>
    private static string Feet(double meters) => $"about {Math.Max(50, Math.Round(meters * 3.28084 / 50) * 50):0} ft";

    private List<Spot> Sights(Route route, List<GeoPoint> line)
    {
        var spots = new List<Spot>();
        foreach (var sight in places.Sights)
        {
            var (distance, at) = Closest(line, sight);
            if (distance > SightReach) continue;
            string kind = KindText(sight.Kind);
            spots.Add(new Spot(sight.Name ?? Capital(kind), $"{(sight.Name is null ? "Unnamed on the map" : Capital(kind))}, {Feet(distance)} from the route",
                "sight", sight.Lat, sight.Lon, at, 0, null, null));
        }

        // Water and parks are sights too. One entry each, where the route gets close.
        double along = 0;
        var waters = new Dictionary<ushort, List<(int Edge, double At)>>();
        var parks = new Dictionary<ushort, List<(int Edge, double At)>>();
        foreach (int e in route.Edges)
        {
            void Note(Dictionary<ushort, List<(int Edge, double At)>> into, ushort key)
            {
                if (!into.TryGetValue(key, out var near)) into[key] = near = [];
                near.Add((e, along));
            }
            if (graph.Water[e] != Graph.NoName && graph.WaterDistance[e] <= 100) Note(waters, graph.Water[e]);
            if (graph.Park[e] != Graph.NoName) Note(parks, graph.Park[e]);
            along += graph.Length[e];
        }
        // A lake and the park around it start at the same point, so keep their markers apart, and off the start.
        var taken = spots.Select(s => graph.Project(new GeoPoint(s.Lat, s.Lon))).Append(graph.Project(line[0])).ToList();
        foreach (var (key, near, length) in Longest(waters, 150))
            spots.Add(Place(near, graph.Names[key], $"Within 350 ft of the water for {Distance(length)}", "water", length));
        foreach (var (key, near, length) in Longest(parks, 200))
            spots.Add(Place(near, graph.Names[key], $"The route spends {Distance(length)} here", "park", length));

        return [.. spots.DistinctBy(s => s.Title + (s.Title.StartsWith("Public") || s.Title.StartsWith("View") ? s.Lat : 0))
            .OrderByDescending(s => s.Kind == "sight" && !s.Reason.StartsWith("Unnamed")).ThenByDescending(s => s.Length)
            .Take(8).OrderBy(s => s.At)];

        IEnumerable<(ushort Key, List<(int Edge, double At)> Near, double Length)> Longest(Dictionary<ushort, List<(int Edge, double At)>> found, double least) =>
            found.Select(f => (f.Key, f.Value, Length: f.Value.Sum(n => (double)graph.Length[n.Edge])))
                .Where(f => f.Length >= least).OrderByDescending(f => f.Length).Take(3);

        // The first point with enough room around it, or else the one with the most.
        Spot Place(List<(int Edge, double At)> near, string title, string reason, string kind, double length)
        {
            var options = near.Select(n =>
            {
                var p = graph.Shape[(graph.ShapeStart[n.Edge] + graph.ShapeStart[n.Edge + 1] - 1) / 2];
                var (x, y) = graph.Project(p);
                return (Point: p, n.At, Room: taken.Min(t => Math.Sqrt(Math.Pow(t.Item1 - x, 2) + Math.Pow(t.Item2 - y, 2))));
            }).ToList();
            var (p, at, _) = options.Where(o => o.Room >= SpotGap).Append(options.MaxBy(o => o.Room)).First();
            taken.Add(graph.Project(p));
            return new Spot(title, reason, kind, p.Lat, p.Lon, at, length, null, kind == "park" ? places.Websites.GetValueOrDefault(title) : null);
        }
    }

    private static string Distance(double meters) => (meters / 1609.344).ToString("0.0", CultureInfo.InvariantCulture) + " mi";
    private static string Capital(string s) => char.ToUpperInvariant(s[0]) + s[1..];
    private static string KindText(string kind) => kind switch
    {
        "artwork" or "street_art" => "public art", "sculpture_statue" => "sculpture", "observation" => "observation tower",
        "childrens_museum" => "children's museum", _ => kind.Replace('_', ' '),
    };

    /// <summary>The nearest few of each kind, in walking order.</summary>
    private List<Stop> Stops(List<GeoPoint> line)
    {
        const double margin = 0.004;  // degrees, a little more than StopReach
        double south = line.Min(p => p.Lat) - margin, north = line.Max(p => p.Lat) + margin;
        double west = line.Min(p => p.Lon) - margin, east = line.Max(p => p.Lon) + margin;
        return [.. places.Stops.Where(s => s.Lat > south && s.Lat < north && s.Lon > west && s.Lon < east)
            .Select(s => (Place: s, Near: Closest(line, s))).Where(x => x.Near.Distance <= StopReach)
            .GroupBy(x => x.Place.Kind).SelectMany(g => g.OrderBy(x => x.Near.Distance).Take(4)).OrderBy(x => x.Near.At)
            .Select(x => new Stop(x.Place.Name, x.Place.Kind, x.Place.Lat, x.Place.Lon, x.Near.At, x.Near.Distance, x.Place.Details))];
    }

    private (double Distance, double At) Closest(List<GeoPoint> line, PlaceEntry place)
    {
        var (x, y) = graph.Project(new GeoPoint(place.Lat, place.Lon));
        double best = double.MaxValue, bestAt = 0, along = 0;
        var (ax, ay) = graph.Project(line[0]);
        for (int i = 1; i < line.Count; i++)
        {
            var (bx, by) = graph.Project(line[i]);
            double dx = bx - ax, dy = by - ay, size = Math.Sqrt(dx * dx + dy * dy);
            double t = size == 0 ? 0 : Math.Clamp(((x - ax) * dx + (y - ay) * dy) / (size * size), 0, 1);
            double d = Math.Sqrt(Math.Pow(ax + t * dx - x, 2) + Math.Pow(ay + t * dy - y, 2));
            if (d < best) { best = d; bestAt = along + t * size; }
            along += size;
            (ax, ay) = (bx, by);
        }
        return (best, bestAt);
    }

    /// <summary>The route in words: named streets and trails in order, with short connections folded in.</summary>
    private List<Leg> Legs(Route route)
    {
        var legs = new List<Leg>();
        foreach (int e in route.Edges)
        {
            string name = graph.Name(graph.Way[e]) ?? graph.Kind[e] switch
            {
                WayKind.Trail => graph.Name(graph.Park[e]) is { } park ? $"Paths in {park}" : "Unnamed path",
                WayKind.Sidewalk => "Sidewalk", _ => "Unnamed street",
            };
            if (legs.Count > 0 && legs[^1].Name == name) legs[^1] = legs[^1] with { Length = legs[^1].Length + graph.Length[e] };
            else legs.Add(new Leg(name, graph.Length[e]));
        }
        var merged = new List<Leg>();
        foreach (var leg in legs)
        {
            if (merged.Count > 0 && (leg.Length < 80 || merged[^1].Name == leg.Name))
                merged[^1] = merged[^1] with { Length = merged[^1].Length + leg.Length };
            else merged.Add(leg);
        }
        return merged;
    }
}

public static class Gpx
{
    public static string Write(string name, Description route)
    {
        XNamespace ns = "http://www.topografix.com/GPX/1/1";
        XAttribute[] At(double lat, double lon) =>
            [new("lat", lat.ToString("F6", CultureInfo.InvariantCulture)), new("lon", lon.ToString("F6", CultureInfo.InvariantCulture))];
        var doc = new XDocument(new XDeclaration("1.0", "utf-8", null),
            new XElement(ns + "gpx", new XAttribute("version", "1.1"), new XAttribute("creator", "Foray"),
                new XElement(ns + "metadata", new XElement(ns + "name", name),
                    new XElement(ns + "copyright", new XAttribute("author", "OpenStreetMap contributors, Overture Maps Foundation"),
                        new XElement(ns + "license", "https://opendatacommons.org/licenses/odbl/1-0/"))),
                route.Spots.Select(s => new XElement(ns + "wpt", At(s.Lat, s.Lon), new XElement(ns + "name", s.Title), new XElement(ns + "desc", s.Reason))),
                new XElement(ns + "trk", new XElement(ns + "name", name),
                    new XElement(ns + "trkseg", route.Line.Select(p => new XElement(ns + "trkpt", At(p.Lat, p.Lon)))))));
        return doc.Declaration + Environment.NewLine + doc;
    }
}
