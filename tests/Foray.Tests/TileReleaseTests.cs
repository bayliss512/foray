using System.Net;
using Foray.Web;
using Microsoft.Extensions.Logging.Abstractions;

namespace Foray.Tests;

public class TileReleaseTests
{
    private const string Ours = "2026-11-18.0", Newer = "2026-12-16.0";

    /// <summary>Answers the way Overture does: no client name is refused, and tiles must be asked for by range.</summary>
    private sealed class Overture(params string[] kept) : HttpMessageHandler, IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            string url = request.RequestUri!.ToString();
            var status = request.Headers.UserAgent.Count == 0 ? HttpStatusCode.Forbidden
                : url.EndsWith("catalog.json") ? HttpStatusCode.OK
                : request.Method != HttpMethod.Get || request.Headers.Range is null ? HttpStatusCode.BadRequest
                : kept.Any(url.Contains) ? HttpStatusCode.PartialContent : HttpStatusCode.NotFound;
            return Task.FromResult(new HttpResponseMessage(status) { Content = new StringContent($"{Ours} {Newer}") });
        }
    }

    private static async Task<string> UrlAfterCheck(params string[] kept)
    {
        var meta = System.Text.Json.JsonSerializer.Deserialize<Meta>($$"""{"release":"{{Ours}}"}""", System.Text.Json.JsonSerializerOptions.Web)!;
        using var tiles = new TileRelease(new Overture(kept), meta, NullLogger<TileRelease>.Instance);
        await tiles.Check(CancellationToken.None);
        return tiles.Url;
    }

    [Fact]
    public async Task Keeps_our_release_while_it_exists() => Assert.EndsWith(Ours, await UrlAfterCheck(Ours, Newer));

    [Fact]
    public async Task Moves_to_a_newer_release_once_ours_is_deleted() => Assert.EndsWith(Newer, await UrlAfterCheck(Newer));

    [Fact]
    public async Task Stays_put_when_no_release_has_the_tiles() => Assert.EndsWith(Ours, await UrlAfterCheck());
}
