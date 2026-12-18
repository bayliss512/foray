using Foray.Core;
using Foray.Core.Anywhere;

namespace Foray.Web;

/// <summary>
/// Walkable networks for anywhere outside the prebuilt area, built from Overture's ready-made tiles when someone
/// first plans a walk there. Tiles and finished networks are kept in memory, so nearby walks are quick.
/// </summary>
public sealed class Areas(ITiles tiles, Weights weights, IConfiguration config, ILogger<Areas> log)
{
    /// <summary>How far out a walk's network reaches, as a share of the walk's length. Loops rarely stray farther.</summary>
    private const double Reach = 0.42, Margin = 300;
    public const int MostTiles = 5;

    private readonly SemaphoreSlim _builds = new(Math.Max(1, Environment.ProcessorCount / 4));
    private readonly int _keep = config.GetValue("AreasKept", 4);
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
                if (_areas.Count > _keep) _areas.RemoveAt(0);
            }
        }
        try { return await lazy.Value.WaitAsync(cancel); }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            lock (_lock) _areas.RemoveAll(a => a.Area == lazy);
            throw;
        }
    }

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
            return area;
        }
        finally { _builds.Release(); }
    }
}
