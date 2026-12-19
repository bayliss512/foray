using System.Collections.Concurrent;
using System.IO.Compression;
using System.Net.Http.Headers;
using Foray.Core.Tiles;
using Microsoft.Extensions.Caching.Memory;

namespace Foray.Web;

/// <summary>Single tiles of Overture's themes, decompressed.</summary>
public interface ITiles
{
    Task<byte[]?> Fetch(string theme, int z, int x, int y, CancellationToken cancel);
}

/// <summary>
/// Tiles from Overture's own servers, read a range at a time. Recent ones stay in memory, up to their share of the
/// memory budget, and every one is kept on disk too when there's a tile cache folder, so memory can stay small.
/// </summary>
public sealed class OvertureTiles(IHttpClientFactory http, TileRelease release, MemoryBudget budget, TileDisk disk) : ITiles, ITrimmable
{
    private readonly MemoryCache _tiles = new(new MemoryCacheOptions { SizeLimit = budget.Tiles });

    /// <summary>The cache already keeps to its size; when memory is short, it drops the older half too.</summary>
    public void Trim(bool urgent)
    {
        if (urgent) _tiles.Compact(0.5);
    }

    private readonly ConcurrentDictionary<(string, string), PMTiles> _archives = new();
    private readonly SemaphoreSlim _downloads = new(8);

    public async Task<byte[]?> Fetch(string theme, int z, int x, int y, CancellationToken cancel)
    {
        string url = release.Url;
        var key = (url, theme, z, x, y);
        if (_tiles.TryGetValue(key, out byte[]? known)) return known;
        if (disk.Read(url, theme, z, x, y) is { } saved)
        {
            Remember(key, saved);
            return saved;
        }
        var archive = _archives.GetOrAdd((url, theme), k => new PMTiles((offset, length, c) => Range($"{k.Item1}/{k.Item2}.pmtiles", offset, length, c)));
        var data = await archive.Tile(z, x, y, cancel) ?? [];
        Remember(key, data);
        disk.Write(url, theme, z, x, y, data);
        return data;
    }

    private void Remember(object key, byte[] data) =>
        _tiles.Set(key, data, new MemoryCacheEntryOptions { Size = Math.Max(1, data.Length), SlidingExpiration = TimeSpan.FromHours(12) });

    private async Task<byte[]> Range(string url, long offset, int length, CancellationToken cancel)
    {
        await _downloads.WaitAsync(cancel);
        try
        {
            using var client = http.CreateClient("overture");
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.Range = new RangeHeaderValue(offset, offset + length - 1);
            using var reply = await client.SendAsync(request, cancel);
            reply.EnsureSuccessStatusCode();
            return await reply.Content.ReadAsByteArrayAsync(cancel);
        }
        finally { _downloads.Release(); }
    }
}

/// <summary>
/// Downloaded tiles kept on disk, so a small memory cache doesn't mean asking Overture for them again. Set
/// TileCachePath to turn it on. Once the folder passes TileCacheMegabytes (2,000 by default), the tiles used least
/// recently go first. It's only a cache: anything that goes wrong here just means downloading the tile again.
/// </summary>
public sealed class TileDisk : ITrimmable
{
    private readonly string? _folder;
    private readonly long _most;
    private readonly ILogger<TileDisk> _log;
    private long _bytes = -1;  // unknown until the first sweep has counted the folder
    private int _sweeping;

    public TileDisk(IConfiguration config, ILogger<TileDisk> log)
    {
        _log = log;
        _most = config.GetValue("TileCacheMegabytes", 2_000L) * 1_000_000;
        if (config["TileCachePath"] is { Length: > 0 } path) _folder = Directory.CreateDirectory(path).FullName;
    }

    public string? Folder => _folder;

    // Each release gets its own folder; an old release's tiles stop being read and are swept out in time.
    private string PathOf(string url, string theme, int z, int x, int y) =>
        Path.Combine(_folder!, url[(url.LastIndexOf('/') + 1)..], theme, $"{z}", $"{x}", $"{y}.mvt.gz");

    public byte[]? Read(string url, string theme, int z, int x, int y)
    {
        if (_folder is null) return null;
        string path = PathOf(url, theme, z, x, y);
        try
        {
            if (!File.Exists(path)) return null;
            byte[] data;
            using (var gzip = new GZipStream(File.OpenRead(path), CompressionMode.Decompress))
            using (var output = new MemoryStream())
            {
                gzip.CopyTo(output);
                data = output.ToArray();
            }
            // Marks it as recently used, so the sweep keeps it.
            File.SetLastWriteTimeUtc(path, DateTime.UtcNow);
            return data;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return null;
        }
    }

    public void Write(string url, string theme, int z, int x, int y, byte[] data)
    {
        if (_folder is null) return;
        string path = PathOf(url, theme, z, x, y), part = $"{path}.{Guid.NewGuid():N}.part";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            using (var gzip = new GZipStream(File.Create(part), CompressionLevel.Fastest)) gzip.Write(data);
            // Written beside it and moved into place, so a reader never sees half a tile.
            File.Move(part, path, overwrite: true);
            if (Interlocked.Read(ref _bytes) >= 0) Interlocked.Add(ref _bytes, new FileInfo(path).Length);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            try { File.Delete(part); } catch (IOException) { }
        }
    }

    /// <summary>Counts the folder the first time, then clears out the least recently used tiles whenever it's over its size.</summary>
    public void Trim(bool urgent)
    {
        if (_folder is null || (Interlocked.Read(ref _bytes) is >= 0 and var known && known <= _most)) return;
        if (Interlocked.Exchange(ref _sweeping, 1) == 1) return;
        _ = Task.Run(() =>
        {
            try { Sweep(); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { _log.LogWarning(e, "Couldn't tidy the tile cache"); }
            finally { Volatile.Write(ref _sweeping, 0); }
        });
    }

    /// <summary>Counts the folder and, if it is over its size, deletes the least recently used tiles. Public for tests.</summary>
    public void Sweep()
    {
        var files = new DirectoryInfo(_folder!).EnumerateFiles("*.mvt.gz", SearchOption.AllDirectories).ToList();
        long total = files.Sum(f => f.Length);
        if (total > _most)
        {
            // Down to four fifths, so it isn't sweeping again on the next tile.
            foreach (var file in files.OrderBy(f => f.LastWriteTimeUtc))
            {
                if (total <= _most * 4 / 5) break;
                // The size is read first: a deleted file can't say how big it was.
                long size = file.Length;
                try { file.Delete(); total -= size; } catch (IOException) { }
            }
            _log.LogInformation("Tile cache trimmed to {Megabytes} MB", total / 1_000_000);
        }
        Interlocked.Exchange(ref _bytes, total);
    }
}

/// <summary>
/// Tiles saved to a folder as theme/z/x/y.mvt.gz, so tests can plan walks outside the prebuilt area without the
/// internet. Set TileFixtures to use it. A tile that isn't saved counts as empty.
/// </summary>
public sealed class SavedTiles(string folder) : ITiles
{
    public Task<byte[]?> Fetch(string theme, int z, int x, int y, CancellationToken cancel)
    {
        string path = Path.Combine(folder, theme, $"{z}", $"{x}", $"{y}.mvt.gz");
        if (!File.Exists(path)) return Task.FromResult<byte[]?>([]);
        using var gzip = new GZipStream(File.OpenRead(path), CompressionMode.Decompress);
        using var output = new MemoryStream();
        gzip.CopyTo(output);
        return Task.FromResult<byte[]?>(output.ToArray());
    }

    /// <summary>Save every tile a walk area needs, for use as test data.</summary>
    public static async Task Save(ITiles from, string folder, Foray.Core.Anywhere.AreaKey key, CancellationToken cancel)
    {
        async Task One(string theme, int z, int x, int y)
        {
            var data = await from.Fetch(theme, z, x, y, cancel);
            if (data is not { Length: > 0 }) return;
            string path = Path.Combine(folder, theme, $"{z}", $"{x}", $"{y}.mvt.gz");
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            await using var gzip = new GZipStream(File.Create(path), CompressionLevel.SmallestSize);
            await gzip.WriteAsync(data, cancel);
        }
        for (int x = key.X - key.Radius; x <= key.X + key.Radius; x++)
            for (int y = key.Y - key.Radius; y <= key.Y + key.Radius; y++)
            {
                await One("transportation", Foray.Core.Anywhere.AreaKey.Zoom, x, y);
                await One("places", Foray.Core.Anywhere.AreaKey.Zoom, x, y);
                await One("base", Foray.Core.Anywhere.AreaBuilder.BaseZoom, x >> 1, y >> 1);
            }
    }
}
