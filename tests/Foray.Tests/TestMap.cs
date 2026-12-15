using Foray.Core;

namespace Foray.Tests;

/// <summary>Small hand-made maps, so every expectation can be checked by eye.</summary>
internal static class TestMap
{
    private static readonly GeoPoint Origin = new(41.2, -96.1);

    public static GeoPoint At(double x, double y) =>
        new(Origin.Lat + y / 111_320, Origin.Lon + x / (111_320 * Math.Cos(Origin.Lat * Math.PI / 180)));

    /// <summary>A street grid. Nodes are numbered row by row from the southwest corner.</summary>
    public static Graph Grid(int size, double block, Func<double, double, float>? mushrooms = null, Func<double, double, WayKind>? kind = null)
    {
        var edges = new List<(int, int)>();
        for (int r = 0; r < size; r++)
            for (int c = 0; c < size; c++)
            {
                if (c + 1 < size) edges.Add((r * size + c, r * size + c + 1));
                if (r + 1 < size) edges.Add((r * size + c, (r + 1) * size + c));
            }
        return Build([.. Enumerable.Range(0, size * size).Select(n => (n % size * block, n / size * block))], edges, mushrooms, kind);
    }

    public static Graph Build((double X, double Y)[] nodes, List<(int A, int B)> edges,
        Func<double, double, float>? mushrooms = null, Func<double, double, WayKind>? kind = null)
    {
        int count = edges.Count;
        var middle = edges.Select(e => ((nodes[e.A].X + nodes[e.B].X) / 2, (nodes[e.A].Y + nodes[e.B].Y) / 2)).ToArray();
        ushort[] none() => [.. Enumerable.Repeat(Graph.NoName, count)];
        return new Graph
        {
            X = [.. nodes.Select(n => (float)n.X)], Y = [.. nodes.Select(n => (float)n.Y)],
            From = [.. edges.Select(e => e.A)], To = [.. edges.Select(e => e.B)],
            Length = [.. edges.Select(e => (float)Math.Sqrt(Math.Pow(nodes[e.A].X - nodes[e.B].X, 2) + Math.Pow(nodes[e.A].Y - nodes[e.B].Y, 2)))],
            ShapeStart = [.. Enumerable.Range(0, count + 1).Select(i => i * 3)],
            Shape = [.. edges.SelectMany((e, i) => new[] { At(nodes[e.A].X, nodes[e.A].Y), At(middle[i].Item1, middle[i].Item2), At(nodes[e.B].X, nodes[e.B].Y) })],
            Way = none(), Park = none(), Water = none(),
            WaterDistance = [.. Enumerable.Repeat((byte)255, count)], WaterKind = new byte[count],
            Kind = [.. middle.Select(m => kind?.Invoke(m.Item1, m.Item2) ?? WayKind.Trail)],
            Around = new Surroundings[count],
            Score = [[.. middle.Select(m => mushrooms?.Invoke(m.Item1, m.Item2) ?? 0f)], new float[count], new float[count]],
            Names = [], Origin = Origin,
        }.Index();
    }

    public static Places NoPlaces => new([], [], [], [], []);
}
