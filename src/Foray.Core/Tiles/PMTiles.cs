using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.IO.Compression;

namespace Foray.Core.Tiles;

/// <summary>Reads bytes from somewhere: a file, or a server that answers range requests.</summary>
public delegate Task<byte[]> ReadRange(long offset, int length, CancellationToken cancel);

/// <summary>
/// Reads single tiles out of a PMTiles (version 3) archive without loading the whole thing.
/// See https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md.
/// </summary>
public sealed class PMTiles(ReadRange read)
{
    private sealed record Header(long RootOffset, int RootLength, long LeafOffset, long DataOffset, byte InternalCompression, byte TileCompression, int MaxZoom);
    private sealed record Entry(ulong TileId, long Offset, int Length, uint RunLength);

    private Task<Header>? _header;
    private readonly ConcurrentDictionary<(long, int), Task<Entry[]>> _directories = new();

    public async Task<int> MaxZoom(CancellationToken cancel) => (await ReadHeader(cancel)).MaxZoom;

    /// <summary>The tile's bytes, decompressed, or null if the archive has no such tile.</summary>
    public async Task<byte[]?> Tile(int z, int x, int y, CancellationToken cancel)
    {
        var header = await ReadHeader(cancel);
        ulong id = TileId(z, x, y);
        long offset = header.RootOffset;
        int length = header.RootLength;
        for (int depth = 0; depth < 4; depth++)
        {
            var entries = await Directory(header, offset, length, cancel);
            var entry = Find(entries, id);
            if (entry is null) return null;
            if (entry.RunLength > 0)
                return Decompress(await read(header.DataOffset + entry.Offset, entry.Length, cancel), header.TileCompression);
            (offset, length) = (header.LeafOffset + entry.Offset, entry.Length);
        }
        throw new InvalidDataException("PMTiles directories nest too deeply.");
    }

    private Task<Header> ReadHeader(CancellationToken cancel) => _header ??= Load();

    private async Task<Header> Load()
    {
        var b = await read(0, 127, CancellationToken.None);
        if (b.Length < 127 || System.Text.Encoding.ASCII.GetString(b, 0, 7) != "PMTiles" || b[7] != 3)
            throw new InvalidDataException("Not a version 3 PMTiles archive.");
        long U64(int at) => (long)BinaryPrimitives.ReadUInt64LittleEndian(b.AsSpan(at));
        return new Header(U64(8), (int)U64(16), U64(40), U64(56), b[97], b[98], b[101]);
    }

    private Task<Entry[]> Directory(Header header, long offset, int length, CancellationToken cancel) =>
        _directories.GetOrAdd((offset, length), async _ =>
        {
            try { return Parse(Decompress(await read(offset, length, cancel), header.InternalCompression)); }
            catch { _directories.TryRemove((offset, length), out var _); throw; }
        });

    private static Entry? Find(Entry[] entries, ulong id)
    {
        int lo = 0, hi = entries.Length - 1;
        while (lo <= hi)
        {
            int mid = (lo + hi) >>> 1;
            if (entries[mid].TileId < id) lo = mid + 1;
            else if (entries[mid].TileId > id) hi = mid - 1;
            else return entries[mid];
        }
        // The last entry before the id: a run of tiles that may cover it, or a leaf directory.
        if (hi < 0) return null;
        var e = entries[hi];
        return e.RunLength == 0 || id - e.TileId < e.RunLength ? e : null;
    }

    private static Entry[] Parse(byte[] data)
    {
        int at = 0;
        ulong Varint()
        {
            ulong value = 0;
            for (int shift = 0; ; shift += 7)
            {
                byte b = data[at++];
                value |= (ulong)(b & 0x7F) << shift;
                if (b < 0x80) return value;
            }
        }
        int count = (int)Varint();
        var ids = new ulong[count];
        var runs = new uint[count];
        var lengths = new int[count];
        var offsets = new long[count];
        ulong last = 0;
        for (int i = 0; i < count; i++) ids[i] = last += Varint();
        for (int i = 0; i < count; i++) runs[i] = (uint)Varint();
        for (int i = 0; i < count; i++) lengths[i] = (int)Varint();
        for (int i = 0; i < count; i++)
        {
            ulong value = Varint();
            offsets[i] = value == 0 && i > 0 ? offsets[i - 1] + lengths[i - 1] : (long)value - 1;
        }
        return [.. Enumerable.Range(0, count).Select(i => new Entry(ids[i], offsets[i], lengths[i], runs[i]))];
    }

    private static byte[] Decompress(byte[] data, byte compression)
    {
        if (compression is 0 or 1 && !(data.Length > 2 && data[0] == 0x1F && data[1] == 0x8B)) return data;
        if (compression is not (0 or 1 or 2)) throw new NotSupportedException($"PMTiles compression {compression} isn't supported.");
        using var gzip = new GZipStream(new MemoryStream(data), CompressionMode.Decompress);
        using var output = new MemoryStream();
        gzip.CopyTo(output);
        return output.ToArray();
    }

    /// <summary>Tiles are numbered zoom by zoom, along a Hilbert curve within each zoom.</summary>
    public static ulong TileId(int z, int x, int y)
    {
        ulong id = ((1UL << (2 * z)) - 1) / 3;
        long px = x, py = y;
        for (long s = 1L << Math.Max(0, z - 1); s > 0 && z > 0; s >>= 1)
        {
            long rx = (px & s) > 0 ? 1 : 0, ry = (py & s) > 0 ? 1 : 0;
            id += (ulong)(s * s * ((3 * rx) ^ ry));
            px &= s - 1;  // only the lower bits matter from here on
            py &= s - 1;
            if (ry == 0)
            {
                if (rx == 1) { px = s - 1 - px; py = s - 1 - py; }
                (px, py) = (py, px);
            }
        }
        return id;
    }
}
