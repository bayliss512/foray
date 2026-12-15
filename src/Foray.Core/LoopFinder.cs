using System.Collections.Concurrent;
using System.Diagnostics;

namespace Foray.Core;

/// <param name="Edges">Edges in walking order.</param>
/// <param name="Nodes">Nodes visited: one more than the number of edges.</param>
public sealed record Route(List<int> Edges, List<int> Nodes, double Length, double Repeated, double Bare, double Quality, bool IsLoop, double Rank);

public sealed record FindResult(IReadOnlyList<Route> Routes, int Candidates, TimeSpan Took);

/// <summary>
/// Finds walks of a chosen length that start and end at one place and pass through high-scoring ground.
///
/// Finding the best such loop exactly is an orienteering problem, far too slow to solve live. Instead:
/// find promising waypoints in every direction, join pairs of them into triangles with paths that avoid
/// each other, and keep the best results.
/// </summary>
public sealed class LoopFinder
{
    public const double Tolerance = 0.10;
    /// <summary>Beyond this share of doubled-back distance, calling it a loop would be misleading.</summary>
    public const double MaxRepeat = 0.35;
    private const int Directions = 16;
    private const double AttractCell = 250;
    private static readonly double[] Rings = [0.14, 0.22, 0.30, 0.38, 0.46];

    private readonly Graph _graph;
    private readonly float[][] _cost;
    private readonly float[][] _attract;
    private readonly ConcurrentBag<Search> _searches = [];

    public TimeSpan Budget { get; init; } = TimeSpan.FromSeconds(2);

    public LoopFinder(Graph graph)
    {
        _graph = graph;
        var modes = Enum.GetValues<Mode>();
        _cost = [.. modes.Select(Costs)];
        _attract = [.. modes.Select(Attraction)];
    }

    /// <summary>How long each edge feels. Good surroundings shorten it; streets without sidewalks stretch it.</summary>
    private float[] Costs(Mode mode)
    {
        var cost = new float[_graph.EdgeCount];
        for (int e = 0; e < cost.Length; e++)
        {
            float way = _graph.Kind[e] switch
            {
                WayKind.Trail => 1f, WayKind.Sidewalk => 1.15f, WayKind.Street => 1.35f, _ => 2.2f,
            };
            cost[e] = _graph.Length[e] * Math.Max(Search.CheapestFactor, way * (1 - 0.6f * Value(mode, e)));
        }
        return cost;
    }

    /// <summary>A foraging walk should still be a pleasant one, so scenery breaks ties.</summary>
    private float Value(Mode mode, int e)
    {
        float scenic = _graph.Score[(int)Mode.Scenic][e];
        return mode == Mode.Scenic ? scenic : 0.85f * _graph.Score[(int)mode][e] + 0.15f * scenic;
    }

    /// <summary>For each node, how much good ground lies around it.</summary>
    private float[] Attraction(Mode mode)
    {
        (int, int) At(int n) => ((int)Math.Floor(_graph.X[n] / AttractCell), (int)Math.Floor(_graph.Y[n] / AttractCell));
        var cells = new Dictionary<(int, int), float>();
        for (int e = 0; e < _graph.EdgeCount; e++)
        {
            var key = At(_graph.From[e]);
            cells[key] = cells.GetValueOrDefault(key) + Value(mode, e) * _graph.Length[e];
        }
        var result = new float[_graph.NodeCount];
        for (int n = 0; n < result.Length; n++)
        {
            var (x, y) = At(n);
            for (int i = -1; i <= 1; i++)
                for (int j = -1; j <= 1; j++)
                    result[n] += cells.GetValueOrDefault((x + i, y + j)) * (i == 0 && j == 0 ? 1f : 0.4f);
        }
        return result;
    }

    public FindResult Find(int start, double target, Mode mode, int count = 3, CancellationToken cancel = default)
    {
        var clock = Stopwatch.StartNew();
        if (!_searches.TryTake(out var search)) search = new Search(_graph);
        try
        {
            var cost = _cost[(int)mode];
            var reached = search.Reach(start, cost, (float)(target * 0.56));
            var waypoints = Waypoints(search, start, reached, target, mode);
            var outAndBack = BestOutAndBack(search, start, reached, target, mode);
            var outward = waypoints.ToDictionary(w => w, w => search.Trace(start, w));
            var distance = waypoints.ToDictionary(w => w, w => (double)search.LengthTo(w));

            var found = new List<Route>();
            int tried = 0;
            foreach (var (a, b) in Triangles(start, waypoints, distance, target, mode))
            {
                if (clock.Elapsed > Budget && found.Count > 0 || clock.Elapsed > Budget * 1.25) break;
                cancel.ThrowIfCancellationRequested();
                if (++tried > 90) break;
                if (Join(search, start, a, b, outward[a], cost, target) is { } edges && Measure(start, edges, target, mode) is { } route
                    && Math.Abs(route.Length - target) <= target * Tolerance && route.Repeated <= MaxRepeat)
                    found.Add(route with { IsLoop = true });
            }

            var chosen = new List<Route>();
            foreach (var route in found.OrderByDescending(r => r.Rank).ThenBy(r => r.Length))
            {
                if (chosen.All(c => Overlap(c, route) < 0.6)) chosen.Add(route);
                if (chosen.Count == count) break;
            }
            if (chosen.Count == 0 && outAndBack is not null) chosen.Add(outAndBack);
            return new FindResult(chosen, tried, clock.Elapsed);
        }
        finally { _searches.Add(search); }
    }

    /// <summary>The most attractive node in each direction at each distance, so options spread out.</summary>
    private List<int> Waypoints(Search search, int start, List<int> reached, double target, Mode mode)
    {
        var best = new Dictionary<(int, int), int>();
        var attract = _attract[(int)mode];
        foreach (int n in reached)
        {
            double share = search.LengthTo(n) / target;
            int ring = Array.FindIndex(Rings, r => Math.Abs(share - r) <= 0.04);
            if (ring < 0) continue;
            double angle = Math.Atan2(_graph.Y[n] - _graph.Y[start], _graph.X[n] - _graph.X[start]) + Math.PI;
            var key = (ring, (int)(angle / (2 * Math.PI) * Directions) % Directions);
            if (!best.TryGetValue(key, out int current) || attract[n] > attract[current] || (attract[n] == attract[current] && n < current))
                best[key] = n;
        }
        return [.. best.OrderBy(p => p.Key).Select(p => p.Value).Distinct()];
    }

    /// <summary>Pairs of waypoints whose triangle should come out near the target length, best first.</summary>
    private IEnumerable<(int A, int B)> Triangles(int start, List<int> waypoints, Dictionary<int, double> distance, double target, Mode mode)
    {
        const double wiggle = 1.35;  // streets and trails run longer than a straight line
        var attract = _attract[(int)mode];
        double top = waypoints.Count == 0 ? 1 : Math.Max(1, waypoints.Max(w => attract[w]));
        var options = new List<(int A, int B, double Rank)>();
        foreach (int a in waypoints)
            foreach (int b in waypoints)
            {
                if (a == b) continue;
                double between = _graph.Distance(a, b);
                if (between < target * 0.08) continue;
                double length = distance[a] + between * wiggle + distance[b] * 1.1;
                double miss = Math.Abs(length - target) / target;
                if (miss > 0.2) continue;
                options.Add((a, b, (attract[a] + attract[b]) / (2 * top) - miss * 2));
            }
        // Take turns between first waypoints, so one attractive spot can't use up the whole budget.
        return options.GroupBy(o => o.A)
            .SelectMany(g => g.OrderByDescending(o => o.Rank).ThenBy(o => o.B).Select((o, i) => (o, Turn: i)))
            .OrderByDescending(x => x.o.Rank - 0.12 * x.Turn).ThenBy(x => x.o.A).ThenBy(x => x.o.B)
            .Select(x => (x.o.A, x.o.B));
    }

    private static List<int>? Join(Search search, int start, int a, int b, List<int> first, float[] cost, double target)
    {
        search.ForgetUsed();
        search.MarkUsed(first);
        double left = target * (1 + Tolerance) * 1.15 - 0;
        if (search.Path(a, b, cost, (float)(left * 0.7)) is not { } second) return null;
        search.MarkUsed(second);
        if (search.Path(b, start, cost, (float)(left * 0.7)) is not { } third) return null;
        return TrimSpurs([.. first, .. second, .. third]);
    }

    /// <summary>Drop pointless out-and-back stubs: walking an edge and then straight back along it.</summary>
    internal static List<int> TrimSpurs(List<int> edges)
    {
        var kept = new List<int>(edges.Count);
        foreach (int e in edges)
        {
            if (kept.Count > 0 && kept[^1] == e) kept.RemoveAt(kept.Count - 1);
            else kept.Add(e);
        }
        return kept;
    }

    private Route? BestOutAndBack(Search search, int start, List<int> reached, double target, Mode mode)
    {
        Route? best = null;
        var ends = reached.Where(n => Math.Abs(search.LengthTo(n) * 2 - target) <= target * Tolerance)
            .OrderByDescending(n => _attract[(int)mode][n]).ThenBy(n => n).Take(40);
        foreach (int n in ends)
        {
            var outward = search.Trace(start, n);
            var route = Measure(start, [.. outward, .. Enumerable.Reverse(outward)], target, mode);
            if (route is not null && (best is null || route.Rank > best.Rank)) best = route;
        }
        return best;
    }

    private Route? Measure(int start, List<int> edges, double target, Mode mode)
    {
        if (edges.Count < 2) return null;
        var nodes = new List<int>(edges.Count + 1) { start };
        double length = 0, bare = 0, worth = 0;
        var seen = new HashSet<int>();
        foreach (int e in edges)
        {
            nodes.Add(_graph.Other(e, nodes[^1]));
            length += _graph.Length[e];
            if (_graph.Kind[e] == WayKind.BareStreet) bare += _graph.Length[e];
            if (seen.Add(e)) worth += Value(mode, e) * _graph.Length[e];
        }
        if (nodes[^1] != start || length <= 0) return null;
        double repeated = RepeatedShare(edges, length), quality = worth / length;
        double rank = quality - 0.8 * repeated - 0.35 * bare / length - 0.8 * Math.Abs(length - target) / target;
        return new Route(edges, nodes, length, repeated, bare, quality, false, rank);
    }

    /// <summary>
    /// The share of a route spent within ~35 m of another part of it. This catches coming back along the
    /// opposite sidewalk, which shares no edges but still feels like repeating yourself.
    /// </summary>
    private double RepeatedShare(List<int> edges, double total)
    {
        const double ignore = 250;
        var visits = new Dictionary<int, List<double>>();
        var at = new double[edges.Count];
        double along = 0;
        for (int i = 0; i < edges.Count; i++)
        {
            at[i] = along + _graph.Length[edges[i]] / 2;
            along += _graph.Length[edges[i]];
            int cell = _graph.Cell[edges[i]];
            if (!visits.TryGetValue(cell, out var list)) visits[cell] = list = [];
            list.Add(at[i]);
        }
        double repeated = 0;
        for (int i = 0; i < edges.Count; i++)
        {
            bool again = false;
            int cell = _graph.Cell[edges[i]];
            for (int dy = -1; dy <= 1 && !again; dy++)
                for (int dx = -1; dx <= 1 && !again; dx++)
                    if (visits.TryGetValue(cell + dy * _graph.CellColumns + dx, out var list))
                        foreach (double other in list)
                        {
                            double gap = Math.Abs(other - at[i]);
                            if (Math.Min(gap, total - gap) > ignore) { again = true; break; }
                        }
            if (again) repeated += _graph.Length[edges[i]];
        }
        return repeated / total;
    }

    private double Overlap(Route a, Route b)
    {
        var cells = new HashSet<int>(a.Edges.Select(e => _graph.Cell[e]));
        return b.Edges.Where(e => cells.Contains(_graph.Cell[e])).Sum(e => _graph.Length[e]) / b.Length;
    }
}
