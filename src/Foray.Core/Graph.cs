using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;

namespace Foray.Core;

public enum Mode { Mushrooms, Berries, Scenic }

/// <summary>What kind of way an edge is. Values match pipeline/build.py.</summary>
public enum WayKind : byte { Trail, Sidewalk, Street, BareStreet }

[Flags]
public enum Surroundings : byte { None = 0, Woods = 1, WoodEdge = 2, NearStream = 4, Eligible = 8, Residential = 16 }

public readonly record struct GeoPoint(double Lat, double Lon);

/// <summary>
/// The walkable network. Columns are plain arrays so 150,000 nodes load in milliseconds and stay compact.
/// </summary>
public sealed class Graph
{
    public const ushort NoName = 0xFFFF;
    private const double MetersPerDegree = 111_320;
    private const double CellSize = 35;
    private const double SnapCellSize = 200;

    public required float[] X { get; init; }
    public required float[] Y { get; init; }
    public required int[] From { get; init; }
    public required int[] To { get; init; }
    public required float[] Length { get; init; }
    public required int[] ShapeStart { get; init; }
    public required GeoPoint[] Shape { get; init; }
    public required ushort[] Way { get; init; }
    public required ushort[] Park { get; init; }
    public required ushort[] Water { get; init; }
    public required byte[] WaterDistance { get; init; }
    public required byte[] WaterKind { get; init; }
    public required WayKind[] Kind { get; init; }
    public required Surroundings[] Around { get; init; }
    /// <summary>Scores from 0 to 1, indexed by mode and then edge.</summary>
    public required float[][] Score { get; init; }
    public required string[] Names { get; init; }
    public required GeoPoint Origin { get; init; }

    public int NodeCount => X.Length;
    public int EdgeCount => From.Length;

    // Adjacency in compressed form: the edges at node n are Adjacent[First[n]..First[n + 1]].
    public int[] First { get; private set; } = [];
    public int[] Adjacent { get; private set; } = [];
    /// <summary>Which 35 m square each edge's middle is in. Used to spot routes that double back nearby.</summary>
    public int[] Cell { get; private set; } = [];
    public int CellColumns { get; private set; }
    public int CellCount { get; private set; }

    private Dictionary<(int, int), List<int>> _snap = [];

    public int Other(int edge, int node) => From[edge] == node ? To[edge] : From[edge];
    public string? Name(ushort index) => index == NoName ? null : Names[index];

    public (float X, float Y) Project(GeoPoint p) => (
        (float)((p.Lon - Origin.Lon) * MetersPerDegree * Math.Cos(Origin.Lat * Math.PI / 180)),
        (float)((p.Lat - Origin.Lat) * MetersPerDegree));

    public float Distance(int a, int b) => MathF.Sqrt((X[a] - X[b]) * (X[a] - X[b]) + (Y[a] - Y[b]) * (Y[a] - Y[b]));

    /// <summary>The nearest node and its distance in meters, or null if none is within reach.</summary>
    public (int Node, double Distance)? Nearest(GeoPoint p, double reach)
    {
        var (x, y) = Project(p);
        int cx = (int)Math.Floor(x / SnapCellSize), cy = (int)Math.Floor(y / SnapCellSize);
        int span = (int)Math.Ceiling(reach / SnapCellSize);
        (int, double)? best = null;
        double limit = reach;
        for (int i = cx - span; i <= cx + span; i++)
            for (int j = cy - span; j <= cy + span; j++)
                if (_snap.TryGetValue((i, j), out var nodes))
                    foreach (int n in nodes)
                    {
                        double d = Math.Sqrt((X[n] - x) * (X[n] - x) + (Y[n] - y) * (Y[n] - y));
                        if (d < limit || (best is null && d <= limit)) { limit = d; best = (n, d); }
                    }
        return best;
    }

    /// <summary>Build the lookups that aren't stored in the file.</summary>
    public Graph Index()
    {
        First = new int[NodeCount + 1];
        for (int e = 0; e < EdgeCount; e++) { First[From[e] + 1]++; if (To[e] != From[e]) First[To[e] + 1]++; }
        for (int n = 0; n < NodeCount; n++) First[n + 1] += First[n];
        Adjacent = new int[First[NodeCount]];
        var next = First.AsSpan(0, NodeCount).ToArray();
        for (int e = 0; e < EdgeCount; e++)
        {
            Adjacent[next[From[e]]++] = e;
            if (To[e] != From[e]) Adjacent[next[To[e]]++] = e;
        }

        for (int n = 0; n < NodeCount; n++)
        {
            var key = ((int)Math.Floor(X[n] / SnapCellSize), (int)Math.Floor(Y[n] / SnapCellSize));
            if (!_snap.TryGetValue(key, out var list)) _snap[key] = list = [];
            list.Add(n);
        }

        float minX = X.Min() - 500, minY = Y.Min() - 500;
        CellColumns = (int)((X.Max() + 500 - minX) / CellSize) + 2;
        CellCount = CellColumns * ((int)((Y.Max() + 500 - minY) / CellSize) + 2);
        Cell = new int[EdgeCount];
        for (int e = 0; e < EdgeCount; e++)
        {
            var (x, y) = Project(Shape[(ShapeStart[e] + ShapeStart[e + 1] - 1) / 2]);
            Cell[e] = Math.Clamp((int)((y - minY) / CellSize) * CellColumns + (int)((x - minX) / CellSize), 0, CellCount - 1);
        }
        return this;
    }

    public static Graph Load(string path)
    {
        using var file = new BinaryReader(File.OpenRead(path));
        if (Encoding.ASCII.GetString(file.ReadBytes(4)) != "FORY") throw new InvalidDataException($"{path} is not a Foray graph.");
        int version = file.ReadInt32();
        if (version != 1) throw new InvalidDataException($"Graph version {version} is not supported. Re-run pipeline/build.py.");
        int nodes = file.ReadInt32(), edges = file.ReadInt32(), points = file.ReadInt32(), textBytes = file.ReadInt32();

        T[] Column<T>(int count) where T : unmanaged
        {
            var values = new T[count];
            file.BaseStream.ReadExactly(MemoryMarshal.AsBytes(values.AsSpan()));
            return values;
        }
        static float[] Unpack(byte[] b) => Array.ConvertAll(b, v => v / 255f);

        int[] lon = Column<int>(nodes), lat = Column<int>(nodes), from = Column<int>(edges), to = Column<int>(edges);
        float[] length = Column<float>(edges);
        int[] shapeStart = Column<int>(edges + 1), shapeLon = Column<int>(points), shapeLat = Column<int>(points);
        ushort[] way = Column<ushort>(edges), park = Column<ushort>(edges), water = Column<ushort>(edges);
        byte[] waterDistance = Column<byte>(edges), waterKind = Column<byte>(edges);
        var kind = Column<WayKind>(edges);
        var around = Column<Surroundings>(edges);
        float[][] score = [Unpack(Column<byte>(edges)), Unpack(Column<byte>(edges)), Unpack(Column<byte>(edges))];
        var names = JsonSerializer.Deserialize<string[]>(file.ReadBytes(textBytes))!;

        var origin = new GeoPoint(41.2, -96.1);
        var graph = new Graph
        {
            X = new float[nodes], Y = new float[nodes], From = from, To = to, Length = length, ShapeStart = shapeStart,
            Shape = [.. Enumerable.Range(0, points).Select(i => new GeoPoint(shapeLat[i] / 1e7, shapeLon[i] / 1e7))],
            Way = way, Park = park, Water = water, WaterDistance = waterDistance, WaterKind = waterKind,
            Kind = kind, Around = around, Score = score, Names = names, Origin = origin,
        };
        for (int n = 0; n < nodes; n++) (graph.X[n], graph.Y[n]) = graph.Project(new GeoPoint(lat[n] / 1e7, lon[n] / 1e7));
        return graph.Index();
    }
}
