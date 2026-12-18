using Foray.Core;
using Microsoft.Extensions.Caching.Memory;

namespace Foray.Web;

/// <param name="Through">Points the route must visit.</param>
/// <param name="End">Where to finish, for a one-way route.</param>
/// <param name="Avoid">Centers of areas to keep out of.</param>
public sealed record LoopRequest(double Lat, double Lon, double Miles, string? Mode,
    GeoPoint[]? Through = null, GeoPoint? End = null, GeoPoint[]? Avoid = null, bool AvoidBare = false);

public sealed record Meta(string Release, string Area, double[] Bounds, int Nodes, int Edges, int Kilometers, int TrailKilometers, int Sights);

public sealed record LoopResponse(Mode Mode, double Miles, GeoPoint Start, IReadOnlyList<Description> Routes, string? Note,
    IReadOnlyList<PlaceEntry> Suggestions);

/// <summary>A request that can't be answered, in words the person can act on.</summary>
public sealed class CannotPlan(string code, string message, IReadOnlyList<PlaceEntry> suggestions) : Exception(message)
{
    public string Code => code;
    public IReadOnlyList<PlaceEntry> Suggestions => suggestions;
}

public sealed class Planner(Graph graph, Places places, Meta meta, LoopFinder finder, Describer describer, National national, IMemoryCache cache)
{
    public const double MinMiles = 1, MaxMiles = 10, MetersPerMile = 1609.344;
    public const int MostPoints = 5;
    private const double SnapReach = 400, AvoidRadius = 200;

    // Searches are pure CPU work. Queueing beats letting a burst of requests slow every one of them down.
    private readonly SemaphoreSlim _slots = new(Math.Max(1, Environment.ProcessorCount - 1));

    public static Dictionary<string, string[]> Validate(LoopRequest r, out Mode mode)
    {
        var errors = new Dictionary<string, string[]>();
        if (!double.IsFinite(r.Lat) || r.Lat is < -90 or > 90) errors["lat"] = ["Latitude must be between -90 and 90."];
        if (!double.IsFinite(r.Lon) || r.Lon is < -180 or > 180) errors["lon"] = ["Longitude must be between -180 and 180."];
        if (!double.IsFinite(r.Miles) || r.Miles is < MinMiles or > MaxMiles) errors["miles"] = [$"Distance must be between {MinMiles} and {MaxMiles} miles."];
        static bool Off(GeoPoint p) => !double.IsFinite(p.Lat) || !double.IsFinite(p.Lon) || p.Lat is < -90 or > 90 || p.Lon is < -180 or > 180;
        if (r.Through?.Length > MostPoints || r.Through?.Any(Off) == true) errors["through"] = [$"Up to {MostPoints} real points to pass through."];
        if (r.Avoid?.Length > MostPoints || r.Avoid?.Any(Off) == true) errors["avoid"] = [$"Up to {MostPoints} real areas to avoid."];
        if (r.End is { } end && Off(end)) errors["end"] = ["The end must be a real point."];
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
            throw new CannotPlan("outside", $"Route planning only covers {meta.Area} so far. The map and guide work across the US.", Suggest(start, mode));
        if (graph.Nearest(start, SnapReach) is not { } snap)
            throw new CannotPlan("no-path", "There's no mapped public path or quiet street within a quarter mile of that spot.", Suggest(start, mode));

        double miles = Math.Round(request.Miles * 4) / 4;
        int Near(GeoPoint p, string what) => graph.Nearest(p, SnapReach)?.Node
            ?? throw new CannotPlan("no-path", $"There's no mapped public path or quiet street within a quarter mile of {what}. Move it or remove it.", []);
        int[] through = [.. (request.Through ?? []).Select((p, i) => Near(p, $"stop {i + 1}"))];
        int? end = request.End is { } e ? Near(e, "the end point") : null;
        if (end == snap.Node) end = null;
        var avoid = request.Avoid ?? [];
        var wishes = new Wishes(through, end, [.. avoid.Select(a => (a, AvoidRadius))], request.AvoidBare);
        bool custom = through.Length > 0 || end is not null;
        var key = (snap.Node, miles, mode, request.AvoidBare, end, string.Join(',', through), string.Join(',', avoid.Select(a => $"{a.Lat:F4}:{a.Lon:F4}")));
        if (cache.TryGetValue(key, out LoopResponse? known)) return known!;

        await _slots.WaitAsync(cancel);
        FindResult found;
        try { found = await Task.Run(() => finder.Find(snap.Node, miles * MetersPerMile, mode, wishes: wishes, cancel: cancel), cancel); }
        finally { _slots.Release(); }
        if (found.Routes.Count == 0)
            throw new CannotPlan("no-route", custom ? "Those points aren't connected by mapped paths or quiet streets. Try moving or removing one."
                : "The paths connected to that spot aren't long enough for this distance. Try a shorter one or another start.", custom ? [] : Suggest(start, mode));

        var routes = found.Routes.Select(r => describer.Describe(r, mode)).ToList();
        var suggestions = new List<PlaceEntry>();
        string? note = null;
        double asked = miles * MetersPerMile, got = routes[0].Length;
        if (custom && Math.Abs(got - asked) > asked * (LoopFinder.Tolerance + 0.02))
            note = $"Your points take {got / MetersPerMile:0.0} miles, {(got > asked ? "more" : "less")} than the {miles:0.##} you asked for.";
        else if (mode != Mode.Scenic && routes[0].HabitatLength < 0.05 * routes[0].Length)
        {
            string looking = mode == Mode.Mushrooms ? "damp woods" : "woodland edge";
            note = routes[0].HabitatLength < 60
                ? $"There's no promising {looking} on public land within range of this start."
                : $"There's very little {looking} on public land within range of this start.";
            if (!custom) suggestions.AddRange(Suggest(start, mode));
        }
        else if (routes[0].Shape == "out-and-back") note = "The paths here don't form a good loop of this length, so this route goes out and comes back the same way.";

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

    /// <summary>Towns and public land across the country, and everything searchable in the route area. Local puts the route area first.</summary>
    public IReadOnlyList<PlaceEntry> Search(string query, bool local)
    {
        query = query.Trim();
        if (query.Length < 2) return [];
        int Kind(string kind) => Array.IndexOf(["park", "trail", "town", "neighborhood", "sight"], kind);
        // Places in the route area come first for someone looking there, unless only part of the name matches and somewhere else matches better.
        bool Near(PlaceEntry p) => p.Lon > meta.Bounds[0] && p.Lon < meta.Bounds[2] && p.Lat > meta.Bounds[1] && p.Lat < meta.Bounds[3];
        var near = places.Search.Select(p => (Place: p, Rank: Match.Rank(p.Name!, p.Name!, query))).Where(x => x.Rank < Match.None)
            .OrderBy(x => x.Rank).ThenBy(x => Kind(x.Place.Kind)).ThenBy(x => x.Place.Name!.Length).Take(8).ToList();
        var far = national.Search(query, 12).Where(p => !Near(p)).ToList();
        if (!local) return [.. far.Take(5).Concat(near.Select(x => x.Place)).Concat(far.Skip(5)).Take(8)];
        var sure = near.Where(x => x.Rank <= 1).Take(5).Select(x => x.Place).ToList();
        var rest = near.Select(x => x.Place).Except(sure);
        return [.. sure.Concat(far.Take(Math.Max(3, 8 - near.Count))).Concat(rest).Take(8)];
    }
}
