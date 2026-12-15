using Foray.Core;
using Microsoft.Extensions.Caching.Memory;

namespace Foray.Web;

public sealed record LoopRequest(double Lat, double Lon, double Miles, string? Mode);

public sealed record Meta(string Release, string Area, double[] Bounds, int Nodes, int Edges, int Kilometers, int TrailKilometers, int Sights);

public sealed record LoopResponse(Mode Mode, double Miles, GeoPoint Start, IReadOnlyList<Description> Routes, string? Note,
    IReadOnlyList<PlaceEntry> Suggestions);

/// <summary>A request that can't be answered, in words the person can act on.</summary>
public sealed class CannotPlan(string code, string message, IReadOnlyList<PlaceEntry> suggestions) : Exception(message)
{
    public string Code => code;
    public IReadOnlyList<PlaceEntry> Suggestions => suggestions;
}

public sealed class Planner(Graph graph, Places places, Meta meta, LoopFinder finder, Describer describer, IMemoryCache cache)
{
    public const double MinMiles = 1, MaxMiles = 10, MetersPerMile = 1609.344;
    private const double SnapReach = 400;

    // Searches are pure CPU work. Queueing beats letting a burst of requests slow every one of them down.
    private readonly SemaphoreSlim _slots = new(Math.Max(1, Environment.ProcessorCount - 1));

    public static Dictionary<string, string[]> Validate(LoopRequest r, out Mode mode)
    {
        var errors = new Dictionary<string, string[]>();
        if (!double.IsFinite(r.Lat) || r.Lat is < -90 or > 90) errors["lat"] = ["Latitude must be between -90 and 90."];
        if (!double.IsFinite(r.Lon) || r.Lon is < -180 or > 180) errors["lon"] = ["Longitude must be between -180 and 180."];
        if (!double.IsFinite(r.Miles) || r.Miles is < MinMiles or > MaxMiles) errors["miles"] = [$"Distance must be between {MinMiles} and {MaxMiles} miles."];
        mode = default;
        if (r.Mode is null || !Enum.GetNames<Mode>().Contains(r.Mode, StringComparer.OrdinalIgnoreCase)) errors["mode"] = ["Mode must be mushrooms, berries or scenic."];
        else mode = Enum.Parse<Mode>(r.Mode, ignoreCase: true);
        return errors;
    }

    public async Task<LoopResponse> Plan(LoopRequest request, Mode mode, CancellationToken cancel)
    {
        var start = new GeoPoint(request.Lat, request.Lon);
        var b = meta.Bounds;
        if (request.Lon < b[0] || request.Lat < b[1] || request.Lon > b[2] || request.Lat > b[3])
            throw new CannotPlan("outside", $"Foray only covers {meta.Area} for now.", Suggest(start, mode));
        if (graph.Nearest(start, SnapReach) is not { } snap)
            throw new CannotPlan("no-path", "There's no mapped public path or quiet street within a quarter mile of that spot.", Suggest(start, mode));

        double miles = Math.Round(request.Miles * 4) / 4;
        var key = (snap.Node, miles, mode);
        if (cache.TryGetValue(key, out LoopResponse? known)) return known!;

        await _slots.WaitAsync(cancel);
        FindResult found;
        try { found = await Task.Run(() => finder.Find(snap.Node, miles * MetersPerMile, mode, cancel: cancel), cancel); }
        finally { _slots.Release(); }
        if (found.Routes.Count == 0)
            throw new CannotPlan("no-route", "The paths connected to that spot aren't long enough for this distance. Try a shorter one or another start.", Suggest(start, mode));

        var routes = found.Routes.Select(r => describer.Describe(r, mode)).ToList();
        var suggestions = new List<PlaceEntry>();
        string? note = null;
        if (mode != Mode.Scenic && routes[0].HabitatLength < 0.05 * routes[0].Length)
        {
            string looking = mode == Mode.Mushrooms ? "damp woods" : "woodland edge";
            note = routes[0].HabitatLength < 60
                ? $"There's no promising {looking} on public land within range of this start."
                : $"There's very little {looking} on public land within range of this start.";
            suggestions.AddRange(Suggest(start, mode));
        }
        else if (!routes[0].IsLoop) note = "The paths here don't form a good loop of this length, so this route goes out and comes back the same way.";

        var response = new LoopResponse(mode, miles, new GeoPoint(routes[0].Line[0].Lat, routes[0].Line[0].Lon), routes, note, suggestions);
        cache.Set(key, response, new MemoryCacheEntryOptions { Size = 1, SlidingExpiration = TimeSpan.FromHours(6) });
        return response;
    }

    /// <summary>Good places to start instead: the mode's best parks, nearest first.</summary>
    private List<PlaceEntry> Suggest(GeoPoint from, Mode mode)
    {
        var (x, y) = graph.Project(from);
        double Distance(PlaceEntry p)
        {
            var (px, py) = graph.Project(new GeoPoint(p.Lat, p.Lon));
            return Math.Sqrt((px - x) * (px - x) + (py - y) * (py - y));
        }
        return [.. places.Starts[mode.ToString().ToLowerInvariant()].OrderBy(Distance).Take(3)];
    }

    public IReadOnlyList<PlaceEntry> Search(string query)
    {
        query = query.Trim();
        if (query.Length < 2) return [];
        int Rank(string name) =>
            name.Equals(query, StringComparison.OrdinalIgnoreCase) ? 0
            : name.StartsWith(query, StringComparison.OrdinalIgnoreCase) ? 1
            : name.Contains(" " + query, StringComparison.OrdinalIgnoreCase) ? 2
            : name.Contains(query, StringComparison.OrdinalIgnoreCase) ? 3 : 9;
        int Kind(string kind) => Array.IndexOf(["park", "trail", "town", "neighborhood", "sight"], kind);
        return [.. places.Search.Select(p => (p, Rank: Rank(p.Name!))).Where(x => x.Rank < 9)
            .OrderBy(x => x.Rank).ThenBy(x => Kind(x.p.Kind)).ThenBy(x => x.p.Name!.Length).Take(8).Select(x => x.p)];
    }
}
