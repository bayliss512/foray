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

/// <summary>Tiles from Overture's own servers, read a range at a time and kept in memory, up to their share of the memory budget.</summary>
public sealed class OvertureTiles(IHttpClientFactory http, TileRelease release, MemoryBudget budget) : ITiles, ITrimmable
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
        var archive = _archives.GetOrAdd((url, theme), k => new PMTiles((offset, length, c) => Range($"{k.Item1}/{k.Item2}.pmtiles", offset, length, c)));
        var data = await archive.Tile(z, x, y, cancel) ?? [];
        _tiles.Set(key, data, new MemoryCacheEntryOptions { Size = Math.Max(1, data.Length), SlidingExpiration = TimeSpan.FromHours(12) });
        return data;
    }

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
