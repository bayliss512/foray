using Foray.Core;
using Foray.Core.Anywhere;

namespace Foray.Web;

/// <summary>
/// Walkable networks for anywhere outside the prebuilt area, built from Overture's ready-made tiles when someone
/// first plans a walk there. Finished networks are kept in memory, up to their share of the memory budget, so
/// nearby walks are quick.
/// </summary>
public sealed class Areas(ITiles tiles, Weights weights, MemoryBudget budget, ILogger<Areas> log) : ITrimmable
{
    /// <summary>How far out a walk's network reaches, as a share of the walk's length. Loops rarely stray farther.</summary>
    private const double Reach = 0.42, Margin = 300;
    public const int MostTiles = 5;

    private readonly SemaphoreSlim _builds = new(Math.Max(1, Environment.ProcessorCount / 4));
    /// <summary>Roughly what a network holds per edge, with its finder, describer and parking made; measured at 320.</summary>
    private const long BytesPerEdge = 400;
    // Areas built or being built, most recently used last.
    private readonly List<(AreaKey Key, Lazy<Task<Area?>> Area)> _areas = [];
    private readonly Lock _lock = new();

    /// <summary>The square of tiles a walk of this length from this start needs, grown to include any other points.</summary>
    public static AreaKey KeyFor(GeoPoint start, double meters, IEnumerable<GeoPoint> others)
    {
        var (x, y) = AreaKey.TileOf(start);
        int radius = (int)Math.Ceiling((meters * Reach + Margin) / AreaKey.TileMeters(start.Lat));
        foreach (var p in others)
        {
            var (px, py) = AreaKey.TileOf(p);
            radius = Math.Max(radius, Math.Max(Math.Abs(px - x), Math.Abs(py - y)) + 1);
        }
        return new AreaKey(x, y, Math.Max(1, radius));
    }

    /// <summary>A network covering the key's square, or null if there's nothing walkable there.</summary>
    public async Task<Area?> For(AreaKey wanted, CancellationToken cancel)
    {
        if (wanted.Radius > MostTiles) throw new ArgumentOutOfRangeException(nameof(wanted), "That area is too large to build.");
        Lazy<Task<Area?>> lazy;
        lock (_lock)
        {
            // Any area that already covers the square will do.
            int found = _areas.FindLastIndex(a => Covers(a.Key, wanted));
            if (found >= 0)
            {
                var hit = _areas[found];
                _areas.RemoveAt(found);
                _areas.Add(hit);
                lazy = hit.Area;
            }
            else
            {
                lazy = new Lazy<Task<Area?>>(() => Build(wanted));
                _areas.Add((wanted, lazy));
            }
        }
        try { return await lazy.Value.WaitAsync(cancel); }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            lock (_lock) _areas.RemoveAll(a => a.Area == lazy);
            throw;
        }
    }

    /// <summary>Lets go of the least recently used networks until the rest fit the budget; all but the newest if memory is short.</summary>
    public void Trim(bool urgent)
    {
        lock (_lock)
        {
            long held = _areas.Sum(a => Bytes(a.Area));
            while (_areas.Count > 1 && (urgent || held > budget.Areas))
            {
                held -= Bytes(_areas[0].Area);
                _areas.RemoveAt(0);
            }
        }
    }

    /// <summary>How many networks are kept, and roughly how much memory they hold.</summary>
    public (int Count, long Bytes) Held() { lock (_lock) return (_areas.Count, _areas.Sum(a => Bytes(a.Area))); }

    // One still being built counts as nothing yet; it's counted once it's done.
    private static long Bytes(Lazy<Task<Area?>> area) =>
        area.IsValueCreated && area.Value.IsCompletedSuccessfully && area.Value.Result is { } done ? done.Graph.EdgeCount * BytesPerEdge : 0;

    private static bool Covers(AreaKey have, AreaKey want) =>
        Math.Abs(have.X - want.X) + want.Radius <= have.Radius && Math.Abs(have.Y - want.Y) + want.Radius <= have.Radius;

    private async Task<Area?> Build(AreaKey key)
    {
        // Built for everyone who asks, so one person leaving doesn't waste the work for the next.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(90));
        await _builds.WaitAsync(timeout.Token);
        try
        {
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var area = await AreaBuilder.Load(tiles.Fetch, key, weights, timeout.Token);
            log.LogInformation("Built a walking network of {Radius} tiles' reach in {Seconds:0.0} s: {Edges} edges",
                key.Radius, clock.Elapsed.TotalSeconds, area?.Graph.EdgeCount ?? 0);
            _ = Task.Run(() => Trim(MemoryBudget.Short()));  // once this one counts, older ones may no longer fit
            return area;
        }
        finally { _builds.Release(); }
    }
}
