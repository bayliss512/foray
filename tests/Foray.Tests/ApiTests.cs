using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Xml.Linq;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Foray.Tests;

/// <summary>The real app on the real Omaha data.</summary>
public class ApiTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _http = factory.WithWebHostBuilder(b => b.UseSetting("LoopsPerMinute", "1000")).CreateClient();
    private static readonly object Zorinsky = new { lat = 41.2187, lon = -96.1655, miles = 4, mode = "berries" };

    private async Task<JsonElement> Post(object body, HttpStatusCode expected)
    {
        var response = await _http.PostAsJsonAsync("/api/loops", body);
        string text = await response.Content.ReadAsStringAsync();
        Assert.True(expected == response.StatusCode, $"{response.StatusCode}: {text[..Math.Min(400, text.Length)]}");
        return JsonDocument.Parse(text).RootElement;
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
    public async Task Outside_the_area_explains_and_suggests()
    {
        var problem = await Post(new { lat = 40.81, lon = -96.70, miles = 4, mode = "scenic" }, HttpStatusCode.UnprocessableEntity);
        Assert.Equal("outside", problem.GetProperty("code").GetString());
        Assert.Equal(3, problem.GetProperty("suggestions").GetArrayLength());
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
        var http = factory.WithWebHostBuilder(b => b.UseSetting("LoopsPerMinute", "2")).CreateClient();
        var codes = new List<HttpStatusCode>();
        for (int i = 0; i < 3; i++) codes.Add((await http.PostAsJsonAsync("/api/loops", Zorinsky)).StatusCode);
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.TooManyRequests], codes);
    }
}
