using Foray.Core;
using Foray.Core.Anywhere;
using Foray.Core.Tiles;
using Foray.Web;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace Foray.Tests;

/// <summary>Reading Overture's tiles and building a walking network from them.</summary>
public class AnywhereTests
{
    private static string Data(string name)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, "data", name))) return Path.Combine(dir.FullName, "data", name);
        throw new FileNotFoundException(name);
    }

    [Theory]
    [InlineData(0, 0, 0, 0UL)]
    [InlineData(1, 1, 0, 4UL)]
    [InlineData(14, 3714, 6232, 143927587UL)]   // reference values from the pmtiles Python package
    [InlineData(13, 1857, 3116, 35981896UL)]
    public void Tile_ids_follow_the_pmtiles_spec(int z, int x, int y, ulong id) => Assert.Equal(id, PMTiles.TileId(z, x, y));

    [Fact]
    public async Task Reads_and_decodes_a_tile_from_an_archive()
    {
        string path = Data("omaha.pmtiles");
        var archive = new PMTiles(async (offset, length, cancel) =>
        {
            await using var file = File.OpenRead(path);
            file.Seek(offset, SeekOrigin.Begin);
            var buffer = new byte[length];
            await file.ReadExactlyAsync(buffer, cancel);
            return buffer;
        });
        // Zorinsky Lake, at the archive's most detailed zoom.
        int z = await archive.MaxZoom(default);
        var (x, y) = (0, 0);
        { int n = 1 << z; double lat = 41.2187 * Math.PI / 180; x = (int)((-96.1655 + 180) / 360 * n); y = (int)((1 - Math.Asinh(Math.Tan(lat)) / Math.PI) / 2 * n); }
        var data = await archive.Tile(z, x, y, default);
        Assert.NotNull(data);
        var layers = VectorTile.Read(data!);
        Assert.NotEmpty(layers);
        var shapes = layers.Values.SelectMany(l => l.Features).Where(f => f.Type == ShapeType.Polygon).ToList();
        Assert.NotEmpty(shapes);
        // Every polygon starts with an outer ring, which has positive area.
        Assert.All(shapes, f => Assert.True(VectorTile.Area(f.Parts[0]) > 0));
        Assert.Null(await archive.Tile(z, x + 5000, y, default));
    }

    [Theory]
    [InlineData(null, false)]
    [InlineData("""[{"access_type":"denied"}]""", true)]
    [InlineData("""[{"access_type":"denied","when":{"mode":["motor_vehicle"]}}]""", false)]
    [InlineData("""[{"access_type":"denied","when":{"heading":"backward"}}]""", false)]
    [InlineData("""[{"access_type":"allowed","when":{"recognized":["as_private"]}}]""", true)]
    [InlineData("""[{"access_type":"denied"},{"access_type":"allowed","when":{"mode":["foot"]}}]""", false)]
    [InlineData("""[{"access_type":"denied","between":[0.5,1.0]}]""", false)]
    public void Access_rules_match_the_pipeline(string? json, bool closedAtStart) =>
        Assert.Equal(closedAtStart, Access.IsClosed(0, 0.4, Access.Closed(json)));

    [Fact]
    public void Lines_are_cut_to_their_own_tile()
    {
        var parts = AreaBuilder.Clip([(-100, 10), (50, 10), (50, 4200), (60, 4200), (60, 20)], 4096);
        Assert.Equal(2, parts.Count);
        Assert.Equal((0.0, 10.0), parts[0][0]);
        Assert.Equal((50.0, 4096.0), parts[0][^1]);
        Assert.Equal((60.0, 4096.0), parts[1][0]);
    }

    [Fact]
    public async Task Builds_a_scored_network_from_saved_tiles()
    {
        var start = new GeoPoint(40.7560, -96.7185);
        var key = Areas.KeyFor(start, 2 * 1609.344, []);
        var tiles = new SavedTiles(ForayApp.Fixtures);
        var area = await AreaBuilder.Load(tiles.Fetch, key, Weights.Load(Data("weights.json")), default);
        Assert.NotNull(area);
        var g = area!.Graph;
        Assert.True(area.Kilometers > 100);
        Assert.Contains(Enum.GetValues<WayKind>(), k => Enumerable.Range(0, g.EdgeCount).Any(e => g.Kind[e] == k));
        Assert.Contains(g.Score[(int)Mode.Mushrooms], s => s >= 0.6f);
        Assert.NotNull(g.Nearest(start, 400));

        // Building twice gives the same network, so cached routes stay valid.
        var again = await AreaBuilder.Load(tiles.Fetch, key, Weights.Load(Data("weights.json")), default);
        Assert.Equal(g.EdgeCount, again!.Graph.EdgeCount);
        Assert.Equal(g.Length.Sum(), again.Graph.Length.Sum());
    }

    [Fact]
    public void Area_keys_grow_to_include_every_point()
    {
        var start = new GeoPoint(40.7560, -96.7185);
        var small = Areas.KeyFor(start, 1609, []);
        var wide = Areas.KeyFor(start, 1609, [new GeoPoint(40.80, -96.7185)]);
        Assert.True(wide.Radius > small.Radius);
        Assert.True(wide.Contains(new GeoPoint(40.80, -96.7185)));
    }

    [Theory]
    [InlineData(1, 1)]      // over budget: only the newest stays
    [InlineData(1000, 2)]   // room for both
    public async Task Keeps_networks_while_they_fit_the_memory_budget(int megabytes, int kept)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MemoryBudgetMegabytes"] = $"{megabytes}" }).Build();
        var areas = new Areas(new SavedTiles(ForayApp.Fixtures), Weights.Load(Data("weights.json")), new MemoryBudget(config), NullLogger<Areas>.Instance);
        var start = new GeoPoint(40.7560, -96.7185);
        var (x, y) = AreaKey.TileOf(start);
        Assert.NotNull(await areas.For(new AreaKey(x, y, 1), default));
        Assert.NotNull(await areas.For(new AreaKey(x + 1, y, 1), default));
        areas.Trim(urgent: false);
        Assert.Equal(kept, areas.Held().Count);
        areas.Trim(urgent: true);
        Assert.Equal(1, areas.Held().Count);
    }

    [Fact]
    public void The_memory_budget_follows_the_machine_unless_set()
    {
        var none = new ConfigurationBuilder().Build();
        long available = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
        Assert.Equal(Math.Clamp(available / 5, 256_000_000, 8_000_000_000), new MemoryBudget(none).Total);
        var set = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["MemoryBudgetMegabytes"] = "300" }).Build();
        Assert.Equal(300_000_000, new MemoryBudget(set).Total);
    }

    [Fact]
    public void The_tile_cache_keeps_tiles_on_disk_and_lets_go_of_the_least_recently_used()
    {
        string folder = Directory.CreateTempSubdirectory("foray-tiles-").FullName;
        try
        {
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
                { ["TileCachePath"] = folder, ["TileCacheMegabytes"] = "1" }).Build();
            var disk = new TileDisk(config, NullLogger<TileDisk>.Instance);
            const string release = "https://tiles.example/2026-11-18.0";
            // Random bytes don't compress, so each tile takes a little over 300 KB on disk.
            byte[] Tile(int seed) { var b = new byte[300_000]; new Random(seed).NextBytes(b); return b; }
            Assert.Null(disk.Read(release, "base", 13, 1, 9));
            for (int i = 0; i < 4; i++)
            {
                disk.Write(release, "base", 13, 1, i, Tile(i));
                File.SetLastWriteTimeUtc(Directory.GetFiles(folder, $"{i}.mvt.gz", SearchOption.AllDirectories)[0], DateTime.UtcNow.AddMinutes(i - 10));
            }
            Assert.Equal(Tile(2), disk.Read(release, "base", 13, 1, 2));
            Assert.NotNull(disk.Read(release, "base", 13, 1, 0));  // read again, so now the most recently used
            disk.Sweep();
            Assert.Null(disk.Read(release, "base", 13, 1, 1));
            Assert.NotNull(disk.Read(release, "base", 13, 1, 0));
            Assert.True(Directory.GetFiles(folder, "*.mvt.gz", SearchOption.AllDirectories).Sum(f => new FileInfo(f).Length) <= 800_000);
        }
        finally { Directory.Delete(folder, true); }
    }

    [Fact]
    public void Without_a_folder_the_tile_cache_does_nothing()
    {
        var disk = new TileDisk(new ConfigurationBuilder().Build(), NullLogger<TileDisk>.Instance);
        disk.Write("https://tiles.example/r", "base", 13, 1, 1, [1, 2, 3]);
        Assert.Null(disk.Read("https://tiles.example/r", "base", 13, 1, 1));
        Assert.Null(disk.Folder);
    }
}
