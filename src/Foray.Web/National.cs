using System.Text.Json;
using System.Text.RegularExpressions;
using Foray.Core;

namespace Foray.Web;

/// <summary>State outlines and the towns and public lands people can search for, from data/us.json.</summary>
public sealed class National
{
    /// <summary>JSON for the map: state outlines, and town labels as [name, lon, lat, zoom].</summary>
    public string States { get; }
    private readonly (string Name, string Full, string Kind, double Lat, double Lon)[] _places;

    public National(string path)
    {
        using var file = JsonDocument.Parse(File.ReadAllBytes(path));
        // Towns to label on the zoomed-out map, each with the zoom it first appears at.
        var labels = file.RootElement.GetProperty("places").EnumerateArray().Where(p => p[2].GetString() == "town" && p[5].GetInt32() >= 8_000)
            .Select(p => $"[{JsonSerializer.Serialize(p[0].GetString())},{p[3].GetRawText()},{p[4].GetRawText()},{p[5].GetInt32() switch
            { > 600_000 => "3.5", > 250_000 => "4.5", > 100_000 => "5.5", > 40_000 => "6.5", > 18_000 => "7.5", _ => "8.3" }}]");
        States = $"{{\"states\":{file.RootElement.GetProperty("states").GetRawText()},\"towns\":[{string.Join(',', labels)}]}}";
        _places = [.. file.RootElement.GetProperty("places").EnumerateArray().Select(p =>
            (p[0].GetString()!, $"{p[0].GetString()}, {p[1].GetString()}", p[2].GetString()!, p[4].GetDouble(), p[3].GetDouble()))];
    }

    /// <summary>The list is stored biggest first, so that's how ties break.</summary>
    public IEnumerable<PlaceEntry> Search(string query, int most) =>
        _places.Select(p => (p, Rank: Match.Rank(p.Name, p.Full, query))).Where(x => x.Rank < Match.None).OrderBy(x => x.Rank).Take(most)
            .Select(x => new PlaceEntry(x.p.Full, x.p.Kind, x.p.Lat, x.p.Lon));
}

public static class Match
{
    public const int None = 9;

    public static int Rank(string name, string full, string query) =>
        name.Equals(query, StringComparison.OrdinalIgnoreCase) || full.Equals(query, StringComparison.OrdinalIgnoreCase)
            || full.Replace(",", "").Equals(query, StringComparison.OrdinalIgnoreCase) ? 0
        : full.StartsWith(query, StringComparison.OrdinalIgnoreCase) ? 1
        : name.Contains(" " + query, StringComparison.OrdinalIgnoreCase) ? 2
        : name.Contains(query, StringComparison.OrdinalIgnoreCase) ? 3 : None;
}

/// <summary>
/// Finds which release of Overture's ready-made tiles to point the map at. Overture deletes each release after
/// about two months, so a fixed address would eventually break the close-up map outside Omaha.
/// </summary>
public sealed partial class TileRelease(IHttpClientFactory http, Meta meta, ILogger<TileRelease> log) : BackgroundService
{
    public const string Host = "https://tiles.overturemaps.org";
    private string _current = meta.Release;

    public string Url => $"{Host}/{_current}";

    [GeneratedRegex(@"\b20\d\d-\d\d-\d\d\.\d+\b")]
    private static partial Regex ReleaseName();

    /// <summary>Every release named in Overture's catalog, newest first.</summary>
    public static IEnumerable<string> Releases(string catalog) => ReleaseName().Matches(catalog).Select(m => m.Value).Distinct().OrderDescending();

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try { await Check(stop); }
            catch (Exception e) when (e is HttpRequestException or TaskCanceledException && !stop.IsCancellationRequested)
            {
                log.LogWarning("Couldn't check for a new Overture release, staying on {Release}: {Reason}", _current, e.Message);
            }
            await Task.Delay(TimeSpan.FromHours(12), stop).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }

    public async Task Check(CancellationToken stop)
    {
        using var client = http.CreateClient();
        client.Timeout = TimeSpan.FromSeconds(20);
        // Overture refuses requests that don't name their client.
        client.DefaultRequestHeaders.UserAgent.ParseAdd("map-release-check/1.0");
        string catalog = await client.GetStringAsync("https://stac.overturemaps.org/catalog.json", stop);
        // Prefer the release the rest of the data came from, for as long as it exists.
        foreach (string release in Releases(catalog).Prepend(meta.Release).Distinct())
        {
            bool complete = true;
            foreach (string theme in new[] { "base", "transportation" })
            {
                // Read the first byte, as the map does: the tile server answers HEAD requests with an error.
                using var request = new HttpRequestMessage(HttpMethod.Get, $"{Host}/{release}/{theme}.pmtiles");
                request.Headers.Range = new(0, 0);
                using var reply = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, stop);
                complete &= reply.IsSuccessStatusCode;
            }
            if (!complete) continue;
            if (_current != release) log.LogInformation("Streaming map tiles from Overture release {Release}", release);
            _current = release;
            return;
        }
        log.LogWarning("No Overture release has the tiles the map needs, staying on {Release}", _current);
    }
}
