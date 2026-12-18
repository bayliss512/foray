using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Foray.Tests;

/// <summary>
/// The real app, with limits out of the way, a throwaway folder for accounts and pins, and saved Overture tiles
/// around Wilderness Park in Lincoln, Nebraska, instead of downloads for walks outside the prebuilt area.
/// </summary>
public sealed class ForayApp : WebApplicationFactory<Program>
{
    private readonly DirectoryInfo _state = Directory.CreateTempSubdirectory("foray-tests-");

    protected override void ConfigureWebHost(IWebHostBuilder builder) => builder
        .UseSetting("StatePath", _state.FullName).UseSetting("LoopsPerMinute", "1000").UseSetting("SignInsPerMinute", "1000")
        .UseSetting("TileFixtures", Fixtures);

    public static string Fixtures
    {
        get
        {
            for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
                if (Directory.Exists(Path.Combine(dir.FullName, "tests", "fixtures", "tiles"))) return Path.Combine(dir.FullName, "tests", "fixtures", "tiles");
            throw new DirectoryNotFoundException("tests/fixtures/tiles not found.");
        }
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { _state.Delete(recursive: true); } catch (IOException) { }  // Windows can hold the file a moment longer
    }
}
