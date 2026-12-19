using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.AspNetCore.Hosting;

namespace Foray.Tests;

/// <summary>The real app on the real Omaha data.</summary>
public class ApiTests(ForayApp app) : IClassFixture<ForayApp>
{
    private readonly HttpClient _http = app.CreateClient();
    private static readonly object Zorinsky = new { lat = 41.2187, lon = -96.1655, miles = 4, mode = "berries" };

    private async Task<JsonElement> Post(object body, HttpStatusCode expected)
    {
        var response = await _http.PostAsJsonAsync("/api/loops", body);
        string text = await response.Content.ReadAsStringAsync();
        Assert.True(expected == response.StatusCode, $"{response.StatusCode}: {text[..Math.Min(400, text.Length)]}");
        return JsonDocument.Parse(text).RootElement;
    }

    [Fact]
    public async Task The_security_policy_lets_in_only_the_site_and_Cloudflare_analytics()
    {
        var csp = (await _http.GetAsync("/")).Headers.GetValues("Content-Security-Policy").Single();
        var rules = csp.Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .ToDictionary(r => r.Split(' ')[0], r => r.Split(' ')[1..]);
        Assert.Equal(["'self'", "https://static.cloudflareinsights.com"], rules["script-src"]);
        Assert.Contains("https://cloudflareinsights.com", rules["connect-src"]);
        Assert.Equal(["'self'"], rules["default-src"]);
        Assert.Equal(["'none'"], rules["frame-ancestors"]);
    }

    [Fact]
    public async Task Scenic_spots_do_not_hide_each_other()
    {
        var plan = await Post(new { lat = 41.2187, lon = -96.1655, miles = 4, mode = "scenic" }, HttpStatusCode.OK);
        var spots = plan.GetProperty("routes")[0].GetProperty("spots").EnumerateArray()
            .Select(s => (Lat: s.GetProperty("lat").GetDouble(), Lon: s.GetProperty("lon").GetDouble())).ToList();
        Assert.True(spots.Count >= 2);
        for (int i = 0; i < spots.Count; i++)
            for (int j = 0; j < i; j++)
                Assert.True(Math.Abs(spots[i].Lat - spots[j].Lat) + Math.Abs(spots[i].Lon - spots[j].Lon) > 0.001, $"Spots {j + 1} and {i + 1} overlap");
    }

    [Fact]
    public async Task Plans_a_loop_with_reasons_at_Zorinsky_Lake()
    {
        var route = (await Post(Zorinsky, HttpStatusCode.OK)).GetProperty("routes")[0];
        Assert.True(route.GetProperty("isLoop").GetBoolean());
        Assert.InRange(route.GetProperty("length").GetDouble(), 4 * 1609.344 * 0.9, 4 * 1609.344 * 1.1);
        Assert.NotEmpty(route.GetProperty("spots").EnumerateArray());
        Assert.All(route.GetProperty("spots").EnumerateArray(), s => Assert.NotEmpty(s.GetProperty("reason").GetString()!));
    }

    [Theory]
    [InlineData(95, -96, 4, "scenic", "lat")]
    [InlineData(41, -196, 4, "scenic", "lon")]
    [InlineData(41.2, -96, 0, "scenic", "miles")]
    [InlineData(41.2, -96, 500, "scenic", "miles")]
    [InlineData(41.2, -96, 4, "truffles", "mode")]
    [InlineData(41.2, -96, 4, "1", "mode")]
    public async Task Bad_input_names_the_problem(double lat, double lon, double miles, string mode, string field) =>
        Assert.True((await Post(new { lat, lon, miles, mode }, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty(field, out _));

    [Fact]
    public async Task Plans_outside_the_prebuilt_area_from_overture_tiles()
    {
        var plan = await Post(new { lat = 40.7560, lon = -96.7185, miles = 2, mode = "mushrooms" }, HttpStatusCode.OK);
        var route = plan.GetProperty("routes")[0];
        Assert.InRange(route.GetProperty("length").GetDouble(), 2 * 1609.344 * 0.9, 2 * 1609.344 * 1.1);
        Assert.True(route.GetProperty("habitatLength").GetDouble() > 500);
        Assert.Contains(route.GetProperty("spots").EnumerateArray(), s => s.GetProperty("title").GetString()!.Contains("Salt Creek"));
        Assert.Contains("Wilderness Park", route.GetProperty("parks")[0].GetString());
        Assert.Equal(0, plan.GetProperty("suggestions").GetArrayLength());
    }

    [Fact]
    public async Task Parking_outside_the_prebuilt_area_comes_from_overture_tiles()
    {
        var response = await _http.PostAsJsonAsync("/api/parking", new { lat = 40.7560, lon = -96.7185 });
        var lots = (await response.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToList();
        Assert.NotEmpty(lots);
        Assert.All(lots, l => Assert.InRange(l.GetProperty("distance").GetDouble(), 0, 1600));
    }

    [Fact]
    public async Task Where_nothing_is_mapped_says_so()
    {
        // No saved tiles here, which looks like ground with no mapped paths.
        var problem = await Post(new { lat = 47.6, lon = -122.3, miles = 2, mode = "scenic" }, HttpStatusCode.UnprocessableEntity);
        Assert.Equal("no-path", problem.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Points_too_far_apart_are_refused()
    {
        var problem = await Post(new { lat = 40.7560, lon = -96.7185, miles = 2, mode = "scenic", end = new { lat = 41.5, lon = -96.7 } }, HttpStatusCode.UnprocessableEntity);
        Assert.Equal("too-far", problem.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Downtown_foraging_admits_there_is_none()
    {
        var plan = await Post(new { lat = 41.2587, lon = -95.9378, miles = 2, mode = "mushrooms" }, HttpStatusCode.OK);
        Assert.Contains("on public land", plan.GetProperty("note").GetString());
        Assert.Equal(3, plan.GetProperty("suggestions").GetArrayLength());
    }

    [Fact]
    public async Task Gpx_downloads_and_parses()
    {
        var response = await _http.PostAsJsonAsync("/api/gpx?route=0", Zorinsky);
        response.EnsureSuccessStatusCode();
        Assert.Equal("application/gpx+xml", response.Content.Headers.ContentType!.MediaType);
        Assert.True(XDocument.Parse(await response.Content.ReadAsStringAsync()).Descendants().Count(e => e.Name.LocalName == "trkpt") > 50);
    }

    [Fact]
    public async Task Search_puts_the_obvious_match_first()
    {
        var found = await _http.GetFromJsonAsync<JsonElement>("/api/search?q=zorinsky");
        Assert.Equal("Zorinsky Lake Park", found[0].GetProperty("name").GetString());
        Assert.Equal(0, (await _http.GetFromJsonAsync<JsonElement>("/api/search?q=z")).GetArrayLength());
    }

    [Fact]
    public async Task The_map_file_supports_range_requests()
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/map/omaha.pmtiles") { Headers = { Range = new RangeHeaderValue(0, 6) } };
        var response = await _http.SendAsync(request);
        Assert.Equal(HttpStatusCode.PartialContent, response.StatusCode);
        Assert.Equal("PMTiles"u8.ToArray(), await response.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task Too_many_requests_are_turned_away()
    {
        var http = app.WithWebHostBuilder(b => b.UseSetting("LoopsPerMinute", "2")).CreateClient();
        var codes = new List<HttpStatusCode>();
        for (int i = 0; i < 3; i++) codes.Add((await http.PostAsJsonAsync("/api/loops", Zorinsky)).StatusCode);
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.TooManyRequests], codes);
    }

    private static readonly object[] Along = [new { lat = 41.2166, lon = -96.1755 }];

    [Fact]
    public async Task Routes_pass_through_chosen_points_and_end_where_asked()
    {
        var route = (await Post(new { lat = 41.2187, lon = -96.1655, miles = 4, mode = "scenic", through = Along }, HttpStatusCode.OK)).GetProperty("routes")[0];
        Assert.True(Nearest(route, 41.2166, -96.1755) < 0.004, "misses the chosen point");
        route = (await Post(new { lat = 41.2187, lon = -96.1655, miles = 2, mode = "scenic", end = Along[0] }, HttpStatusCode.OK)).GetProperty("routes")[0];
        Assert.Equal("one-way", route.GetProperty("shape").GetString());
        var last = route.GetProperty("line").EnumerateArray().Last();
        Assert.True(Math.Abs(last.GetProperty("lat").GetDouble() - 41.2166) < 0.004, "ends somewhere else");
    }

    [Fact]
    public async Task Routes_keep_out_of_areas_to_avoid()
    {
        var before = (await Post(Zorinsky, HttpStatusCode.OK)).GetProperty("routes")[0].GetProperty("line").EnumerateArray().ToList();
        var middle = before[before.Count / 2];
        double lat = middle.GetProperty("lat").GetDouble(), lon = middle.GetProperty("lon").GetDouble();
        var after = (await Post(new { lat = 41.2187, lon = -96.1655, miles = 4, mode = "berries", avoid = new[] { new { lat, lon } } }, HttpStatusCode.OK)).GetProperty("routes")[0];
        Assert.True(Nearest(after, lat, lon) > 0.001, "still goes there");
    }

    [Fact]
    public async Task Too_many_points_are_refused()
    {
        var through = Enumerable.Repeat(Along[0], 6);
        Assert.True((await Post(new { lat = 41.2, lon = -96, miles = 4, mode = "scenic", through }, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("through", out _));
    }

    private static double Nearest(JsonElement route, double lat, double lon) => route.GetProperty("line").EnumerateArray()
        .Min(p => Math.Abs(p.GetProperty("lat").GetDouble() - lat) + Math.Abs(p.GetProperty("lon").GetDouble() - lon));

    [Fact]
    public async Task Parking_is_close_and_says_what_it_is()
    {
        var response = await _http.PostAsJsonAsync("/api/parking", new { lat = 41.2187, lon = -96.1655 });
        var options = (await response.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToList();
        Assert.NotEmpty(options);
        Assert.All(options, o => Assert.Contains(o.GetProperty("kind").GetString(), new[] { "lot", "street" }));
        Assert.All(options, o => Assert.InRange(o.GetProperty("distance").GetDouble(), 0, 3000));
    }

    [Fact]
    public async Task Says_roughly_where_a_visitor_is_or_nothing()
    {
        async Task<string> Here(string? lat, string? lon)
        {
            var request = new HttpRequestMessage(HttpMethod.Get, "/api/here");
            if (lat is not null) request.Headers.Add("cf-iplatitude", lat);
            if (lon is not null) request.Headers.Add("cf-iplongitude", lon);
            var response = await _http.SendAsync(request);
            Assert.True(response.Headers.CacheControl!.NoStore);
            return await response.Content.ReadAsStringAsync();
        }
        Assert.Equal("{\"at\":{\"lat\":47.6,\"lon\":-122.3}}", await Here("47.60621", "-122.33207"));
        foreach (var (lat, lon) in new[] { (null, null), ("47.6", null), ("north", "-122"), ("95", "-122"), ("NaN", "1") }) Assert.Equal("{\"at\":null}", await Here(lat, lon));
    }

    [Fact]
    public async Task Search_puts_the_route_area_first_only_for_people_looking_there()
    {
        async Task<string> First(bool local) => (await _http.GetFromJsonAsync<JsonElement>($"/api/search?q=fairview&local={local}"))[0].GetProperty("name").GetString()!;
        Assert.DoesNotContain(", ", await First(true));
        Assert.Contains(", ", await First(false));
        Assert.Equal("Zorinsky Lake Park", (await _http.GetFromJsonAsync<JsonElement>("/api/search?q=zorinsky%20lake"))[0].GetProperty("name").GetString());
    }

    [Fact]
    public async Task Search_covers_the_country()
    {
        var far = await _http.GetFromJsonAsync<JsonElement>("/api/search?q=asheville");
        Assert.Equal("Asheville, NC", far[0].GetProperty("name").GetString());
        var none = await _http.GetFromJsonAsync<JsonElement>("/api/search?q=precinct");
        Assert.DoesNotContain(none.EnumerateArray(), p => p.GetProperty("name").GetString()!.EndsWith("Precinct"));
    }

    [Fact]
    public async Task The_guide_has_species_for_every_region()
    {
        var guide = await _http.GetFromJsonAsync<JsonElement>("/api/guide");
        var species = guide.GetProperty("species").EnumerateArray().ToList();
        foreach (var region in guide.GetProperty("regions").EnumerateArray())
            Assert.True(species.Count(s => s.GetProperty("regions").TryGetProperty(region.GetProperty("id").GetString()!, out _)) >= 8, region.ToString());
        Assert.All(species, s => Assert.NotEmpty(s.GetProperty("confused").GetString()!));
        Assert.All(species.Where(s => s.GetProperty("group").GetString() == "mushrooms"), s => Assert.NotEmpty(s.GetProperty("cooking").GetString()!));
    }

    [Fact]
    public void The_newest_tile_release_is_tried_first() =>
        Assert.Equal(["2026-12-16.0", "2026-11-18.0"], Foray.Web.TileRelease.Releases("<a>2026-11-18.0</a> 2026-12-16.0 2026-11-18.0"));
}
