namespace Foray.Core;

/// <summary>Somewhere to leave a car and start walking.</summary>
/// <param name="Kind">"lot" for mapped parking, "street" for a residential street beside a path.</param>
/// <param name="Distance">Straight-line meters from the point asked about.</param>
public sealed record StartOption(string Name, string Kind, double Lat, double Lon, double Distance, Dictionary<string, string>? Details);

/// <summary>Suggests where to park near a place: mapped lots first, then residential streets that meet a path.</summary>
public sealed class ParkingFinder
{
    private const double LotReach = 1600, StreetReach = 900, WalkToNetwork = 120, Apart = 180;

    private readonly Graph _graph;
    private readonly List<(StartOption Option, float X, float Y)> _lots = [];
    private readonly List<(int Node, ushort Street)> _curbs = [];

    public ParkingFinder(Graph graph, Places places)
    {
        _graph = graph;
        foreach (var p in places.Parking)
        {
            var at = new GeoPoint(p.Lat, p.Lon);
            if (graph.Nearest(at, WalkToNetwork) is not { } near) continue;
            string? park = graph.Adjacent[graph.First[near.Node]..graph.First[near.Node + 1]].Select(e => graph.Name(graph.Park[e])).FirstOrDefault(n => n is not null);
            var (x, y) = graph.Project(at);
            _lots.Add((new StartOption(p.Name ?? (park is null ? "Parking area" : $"Parking at {park}"), "lot", p.Lat, p.Lon, 0, p.Details), x, y));
        }

        // Where a residential street meets a trail, there's usually a curb to park at. Nothing in the data says
        // whether parking is allowed, and the app says so.
        for (int n = 0; n < graph.NodeCount; n++)
        {
            ushort street = Graph.NoName;
            bool trail = false;
            for (int i = graph.First[n]; i < graph.First[n + 1]; i++)
            {
                int e = graph.Adjacent[i];
                if (graph.Kind[e] == WayKind.Trail) trail = true;
                else if (graph.Around[e].HasFlag(Surroundings.Residential) && graph.Way[e] != Graph.NoName) street = graph.Way[e];
            }
            if (trail && street != Graph.NoName) _curbs.Add((n, street));
        }
    }

    public List<StartOption> Near(GeoPoint point)
    {
        var (x, y) = _graph.Project(point);
        double From(float px, float py) => Math.Sqrt((px - x) * (px - x) + (py - y) * (py - y));
        var chosen = new List<(StartOption Option, float X, float Y)>();
        void Pick(IEnumerable<(StartOption Option, float X, float Y)> options, int most)
        {
            int taken = 0;
            foreach (var o in options.OrderBy(o => o.Option.Distance))
            {
                if (taken == most) return;
                if (chosen.Any(c => Math.Sqrt(Math.Pow(c.X - o.X, 2) + Math.Pow(c.Y - o.Y, 2)) < Apart)) continue;
                chosen.Add(o);
                taken++;
            }
        }
        Pick(_lots.Select(l => (l.Option with { Distance = From(l.X, l.Y) }, l.X, l.Y)).Where(l => l.Item1.Distance <= LotReach), 3);
        Pick(_curbs.Where(c => From(_graph.X[c.Node], _graph.Y[c.Node]) <= StreetReach).Select(c =>
        {
            var edge = _graph.Adjacent[_graph.First[c.Node]];
            var at = _graph.From[edge] == c.Node ? _graph.Shape[_graph.ShapeStart[edge]] : _graph.Shape[_graph.ShapeStart[edge + 1] - 1];
            return (new StartOption(_graph.Names[c.Street], "street", at.Lat, at.Lon, From(_graph.X[c.Node], _graph.Y[c.Node]), null), _graph.X[c.Node], _graph.Y[c.Node]);
        }), 2);
        return [.. chosen.Select(c => c.Option)];
    }
}
