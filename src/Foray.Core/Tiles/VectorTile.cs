using System.Text;

namespace Foray.Core.Tiles;

public enum ShapeType : byte { Unknown, Point, Line, Polygon }

/// <summary>One feature from a Mapbox Vector Tile, in the tile's own coordinates (0 to Extent).</summary>
public sealed class TileFeature(ShapeType type, Dictionary<string, object?> properties, List<List<(int X, int Y)>> parts)
{
    public ShapeType Type => type;
    public Dictionary<string, object?> Properties => properties;
    /// <summary>Points, lines or rings. For polygons, rings with positive area start a new polygon and the rest are its holes.</summary>
    public List<List<(int X, int Y)>> Parts => parts;

    public string? Text(string key) => properties.GetValueOrDefault(key) as string;
    public double? Number(string key) => properties.GetValueOrDefault(key) switch
    {
        double d => d, float f => f, long l => l, ulong u => u, _ => null,
    };
}

public sealed record TileLayer(string Name, int Extent, List<TileFeature> Features);

/// <summary>
/// A small decoder for Mapbox Vector Tiles (https://github.com/mapbox/vector-tile-spec). Only the layers asked for
/// are decoded, because a downtown transportation tile can hold tens of thousands of features.
/// </summary>
public static class VectorTile
{
    public static Dictionary<string, TileLayer> Read(byte[] data, IReadOnlySet<string>? only = null)
    {
        var layers = new Dictionary<string, TileLayer>();
        var reader = new Reader(data, 0, data.Length);
        while (reader.More)
        {
            var (field, wire) = reader.Key();
            if (field == 3 && wire == 2)
            {
                var layer = Layer(reader.Message(), only);
                if (layer is not null) layers[layer.Name] = layer;
            }
            else reader.Skip(wire);
        }
        return layers;
    }

    private static TileLayer? Layer(Reader r, IReadOnlySet<string>? only)
    {
        string name = "";
        int extent = 4096;
        var keys = new List<string>();
        var values = new List<object?>();
        var features = new List<Reader>();
        // The name can come after the features, so features are collected first and decoded at the end.
        while (r.More)
        {
            var (field, wire) = r.Key();
            switch (field)
            {
                case 1 when wire == 2: name = r.Text(); break;
                case 2 when wire == 2: features.Add(r.Message()); break;
                case 3 when wire == 2: keys.Add(r.Text()); break;
                case 4 when wire == 2: values.Add(Value(r.Message())); break;
                case 5 when wire == 0: extent = (int)r.Varint(); break;
                default: r.Skip(wire); break;
            }
        }
        if (only is not null && !only.Contains(name)) return null;
        return new TileLayer(name, extent, [.. features.Select(f => Feature(f, keys, values))]);
    }

    private static object? Value(Reader r)
    {
        object? value = null;
        while (r.More)
        {
            var (field, wire) = r.Key();
            value = field switch
            {
                1 => r.Text(),
                2 => (double)BitConverter.Int32BitsToSingle((int)r.Fixed32()),
                3 => BitConverter.Int64BitsToDouble((long)r.Fixed64()),
                4 => (long)r.Varint(),
                5 => (long)r.Varint(),
                6 => Zigzag(r.Varint()),
                7 => r.Varint() != 0,
                _ => Skipped(r, wire),
            };
        }
        return value;
    }

    private static object? Skipped(Reader r, int wire)
    {
        r.Skip(wire);
        return null;
    }

    private static TileFeature Feature(Reader r, List<string> keys, List<object?> values)
    {
        var type = ShapeType.Unknown;
        var properties = new Dictionary<string, object?>();
        var parts = new List<List<(int, int)>>();
        while (r.More)
        {
            var (field, wire) = r.Key();
            if (field == 2 && wire == 2)
            {
                var tags = r.Message();
                while (tags.More)
                {
                    int k = (int)tags.Varint(), v = (int)tags.Varint();
                    if (k < keys.Count && v < values.Count) properties[keys[k]] = values[v];
                }
            }
            else if (field == 3 && wire == 0) type = (ShapeType)r.Varint();
            else if (field == 4 && wire == 2) parts = Geometry(r.Message());
            else r.Skip(wire);
        }
        return new TileFeature(type, properties, parts);
    }

    private static List<List<(int, int)>> Geometry(Reader r)
    {
        var parts = new List<List<(int, int)>>();
        List<(int, int)>? part = null;
        int x = 0, y = 0;
        while (r.More)
        {
            uint command = (uint)r.Varint();
            int id = (int)(command & 7), count = (int)(command >> 3);
            if (id == 7)
            {
                if (part is { Count: > 0 }) part.Add(part[0]);
                continue;
            }
            for (int i = 0; i < count; i++)
            {
                x += (int)Zigzag(r.Varint());
                y += (int)Zigzag(r.Varint());
                if (id == 1) parts.Add(part = []);
                part?.Add((x, y));
            }
        }
        return parts;
    }

    private static long Zigzag(ulong v) => (long)(v >> 1) ^ -(long)(v & 1);

    /// <summary>Twice the signed area of a ring, in tile units. Positive for the outer rings of polygons.</summary>
    public static long Area(List<(int X, int Y)> ring)
    {
        long sum = 0;
        for (int i = 0, j = ring.Count - 1; i < ring.Count; j = i++)
            sum += (long)(ring[j].X - ring[i].X) * (ring[j].Y + ring[i].Y);
        return sum;
    }

    private sealed class Reader(byte[] data, int start, int end)
    {
        private int _at = start;
        public bool More => _at < end;

        public (int Field, int Wire) Key()
        {
            ulong key = Varint();
            return ((int)(key >> 3), (int)(key & 7));
        }

        public ulong Varint()
        {
            ulong value = 0;
            for (int shift = 0; ; shift += 7)
            {
                byte b = data[_at++];
                value |= (ulong)(b & 0x7F) << shift;
                if (b < 0x80) return value;
            }
        }

        public uint Fixed32() { uint v = BitConverter.ToUInt32(data, _at); _at += 4; return v; }
        public ulong Fixed64() { ulong v = BitConverter.ToUInt64(data, _at); _at += 8; return v; }

        public Reader Message()
        {
            int length = (int)Varint();
            var inner = new Reader(data, _at, _at + length);
            _at += length;
            return inner;
        }

        public string Text()
        {
            int length = (int)Varint();
            string s = Encoding.UTF8.GetString(data, _at, length);
            _at += length;
            return s;
        }

        public void Skip(int wire)
        {
            switch (wire)
            {
                case 0: Varint(); break;
                case 1: _at += 8; break;
                case 2: _at += (int)Varint(); break;
                case 5: _at += 4; break;
                default: throw new InvalidDataException($"Unknown protobuf wire type {wire}.");
            }
        }
    }
}
