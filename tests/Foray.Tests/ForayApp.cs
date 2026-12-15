using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Foray.Tests;

/// <summary>The real app, with limits out of the way and a throwaway folder for accounts and pins.</summary>
public sealed class ForayApp : WebApplicationFactory<Program>
{
    private readonly DirectoryInfo _state = Directory.CreateTempSubdirectory("foray-tests-");

    protected override void ConfigureWebHost(IWebHostBuilder builder) => builder
        .UseSetting("StatePath", _state.FullName).UseSetting("LoopsPerMinute", "1000").UseSetting("SignInsPerMinute", "1000");

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { _state.Delete(recursive: true); } catch (IOException) { }  // Windows can hold the file a moment longer
    }
}
