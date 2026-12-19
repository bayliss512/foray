using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using Foray.Core;
using Foray.Core.Anywhere;
using Foray.Web;
using Foray.Web.Accounts;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.ResponseCompression;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.FileProviders;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(o => { o.AddServerHeader = false; o.Limits.MaxRequestBodySize = 16 * 1024; });

string data = FindData(builder.Configuration["DataPath"], builder.Environment.ContentRootPath);
// Map files too large for the repository live in maps/ beside data/, and take the place of data/'s smaller copies.
string maps = Path.GetFullPath(builder.Configuration["MapsPath"] is { Length: > 0 } m ? m : Path.Combine(data, "..", "maps"));
var graph = Graph.Load(Path.Combine(data, "graph.bin"));
var places = Places.Load(Path.Combine(data, "places.json"));
var meta = JsonSerializer.Deserialize<Meta>(File.ReadAllText(Path.Combine(data, "meta.json")), JsonSerializerOptions.Web)!;

var national = new National(Path.Combine(data, "us.json"));
byte[] guide = File.ReadAllBytes(Path.Combine(data, "guide.json"));

// Accounts and pins are the only things Foray writes. In the container they live on a volume.
builder.AddAccounts();
builder.Services.AddSingleton(national).AddSingleton(new ParkingFinder(graph, places));
builder.Services.AddHttpClient();
// Walks outside the prebuilt area are planned on networks built from Overture's tiles. Overture refuses requests that don't name their client.
builder.Services.AddHttpClient("overture", c => { c.Timeout = TimeSpan.FromSeconds(30); c.DefaultRequestHeaders.UserAgent.ParseAdd("map-tiles/1.0"); });
builder.Services.AddSingleton(Weights.Load(Path.Combine(data, "weights.json"))).AddSingleton<MemoryBudget>().AddSingleton<Areas>();
builder.Services.AddSingleton<ITrimmable>(s => s.GetRequiredService<Areas>()).AddHostedService<MemoryWatch>();
if (builder.Configuration["TileFixtures"] is { Length: > 0 } saved) builder.Services.AddSingleton<ITiles>(new SavedTiles(Path.GetFullPath(saved, builder.Environment.ContentRootPath)));
else builder.Services.AddSingleton<OvertureTiles>().AddSingleton<ITiles>(s => s.GetRequiredService<OvertureTiles>())
    .AddSingleton<ITrimmable>(s => s.GetRequiredService<OvertureTiles>());
builder.Services.AddSingleton<TileDisk>().AddSingleton<ITrimmable>(s => s.GetRequiredService<TileDisk>());
builder.Services.AddSingleton<TileRelease>().AddHostedService(s => s.GetRequiredService<TileRelease>());
builder.Services.AddSingleton(graph).AddSingleton(places).AddSingleton(meta);
// How long the search for a loop may run before settling for what it has. Tests raise it so a busy machine finds the same routes as a quiet one.
var loopBudget = TimeSpan.FromSeconds(builder.Configuration.GetValue("LoopSeconds", 2.0));
builder.Services.AddSingleton(new LoopFinder(graph) { Budget = loopBudget }).AddSingleton<Describer>().AddSingleton<Planner>();
builder.Services.AddSingleton<IMemoryCache>(_ => new MemoryCache(new MemoryCacheOptions { SizeLimit = 2000 }));
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));
builder.Services.AddProblemDetails();
builder.Services.AddResponseCompression(o =>
{
    o.EnableForHttps = true;
    o.MimeTypes = [.. ResponseCompressionDefaults.MimeTypes, "application/gpx+xml", "image/svg+xml"];
});
// The Cloudflare Tunnel is the only way in, so its forwarded headers can be trusted.
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});
int perMinute = builder.Configuration.GetValue("LoopsPerMinute", 40);
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.OnRejected = async (c, cancel) =>
    {
        c.HttpContext.Response.Headers.RetryAfter = "30";
        await c.HttpContext.Response.WriteAsJsonAsync(new { code = "busy", detail = "That's a lot of requests at once. Try again in half a minute." }, cancel);
    };
    o.AddPolicy("loops", http => RateLimitPartition.GetSlidingWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new SlidingWindowRateLimiterOptions { PermitLimit = perMinute, Window = TimeSpan.FromMinutes(1), SegmentsPerWindow = 6 }));
    // Hashing a password is deliberately slow, so guesses and sign-ups are limited harder.
    void Fixed(string name, int permits) => o.AddPolicy(name, http => RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown", _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = TimeSpan.FromMinutes(1) }));
    Fixed("auth", builder.Configuration.GetValue("SignInsPerMinute", 10));
    Fixed("pins", 120);
});

var app = builder.Build();
app.Logger.LogInformation("Keeping up to {Megabytes} MB of networks and tiles", app.Services.GetRequiredService<MemoryBudget>().Total / 1_000_000);
if (Directory.Exists(maps)) app.Logger.LogInformation("Serving larger map files from {Maps}", maps);
if (app.Services.GetRequiredService<TileDisk>().Folder is { } tileCache) app.Logger.LogInformation("Keeping downloaded tiles in {Folder}", tileCache);
app.UseForwardedHeaders();
app.UseExceptionHandler();
app.Use((http, next) =>
{
    var h = http.Response.Headers;
    h.XContentTypeOptions = "nosniff";
    h.XFrameOptions = "DENY";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    h["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=()";
    // MapLibre runs its worker from a blob and sets inline styles on map elements. Cloudflare adds its cookie-free
    // Web Analytics script to pages it serves; it loads from static.cloudflareinsights.com and reports to cloudflareinsights.com.
    h.ContentSecurityPolicy = "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; img-src 'self' data: blob:; " +
        "style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; " +
        $"connect-src 'self' {TileRelease.Host} https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
    return next();
});
app.UseResponseCompression();
app.UseAuthentication();
app.UseRateLimiter();

app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions
{
    ContentTypeProvider = Types(),
    OnPrepareResponse = c => c.Context.Response.Headers.CacheControl =
        c.Context.Request.Path.StartsWithSegments("/assets") ? "public, max-age=31536000, immutable"
        : c.Context.Request.Path.StartsWithSegments("/glyphs") ? "public, max-age=604800" : "no-cache",
});

// Static file handling answers range requests, which is how the map reads single tiles out of one file.
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = Directory.Exists(maps) ? new CompositeFileProvider(new PhysicalFileProvider(maps), new PhysicalFileProvider(data)) : new PhysicalFileProvider(data),
    RequestPath = "/map",
    ContentTypeProvider = new FileExtensionContentTypeProvider(new Dictionary<string, string> { [".pmtiles"] = "application/vnd.pmtiles", [".webp"] = "image/webp" }),
    OnPrepareResponse = c => c.Context.Response.Headers.CacheControl = "public, max-age=86400",
});

app.MapGet("/healthz", () => Results.Text("ok"));
app.MapGet("/api/meta", (TileRelease tiles) => new { meta.Release, meta.Area, meta.Bounds, meta.Kilometers, meta.Sights, Tiles = tiles.Url });
app.MapGet("/api/states", (HttpContext http) => Cached(http, Results.Text(national.States, "application/json")));
app.MapGet("/api/guide", (HttpContext http) => Cached(http, Results.Bytes(guide, "application/json")));
app.MapAccounts();
app.MapGet("/api/search", (string? q, bool? local, Planner planner) => planner.Search(q is { Length: > 80 } ? q[..80] : q ?? "", local ?? false));
app.MapGet("/api/here", (HttpContext http) => { http.Response.Headers.CacheControl = "no-store"; return new { at = Visitor.Near(http.Request.Headers) }; });

// Where to park near a point. A POST for the same reason as GPX below.
app.MapPost("/api/parking", async (GeoPoint at, ParkingFinder parking, Planner planner, CancellationToken cancel) =>
{
    if (!double.IsFinite(at.Lat) || !double.IsFinite(at.Lon) || at.Lat is < -85 or > 85 || at.Lon is < -180 or > 180) return Results.BadRequest();
    try { return Results.Ok(await planner.Parking(at, parking, cancel)); }
    catch (HttpRequestException) { return Results.Ok(Array.Empty<StartOption>()); }
}).RequireRateLimiting("loops");

app.MapPost("/api/loops", async (LoopRequest request, Planner planner, CancellationToken cancel) =>
{
    var errors = Planner.Validate(request, out var mode);
    if (errors.Count > 0) return Results.ValidationProblem(errors);
    try { return Results.Ok(await planner.Plan(request, mode, cancel)); }
    catch (CannotPlan e) { return Sorry(e); }
}).RequireRateLimiting("loops");

// A POST, like planning, so that start points never end up in an access log.
app.MapPost("/api/gpx", async (LoopRequest request, int? route, Planner planner, CancellationToken cancel) =>
{
    var errors = Planner.Validate(request, out var parsed);
    if (errors.Count > 0) return Results.ValidationProblem(errors);
    try
    {
        var plan = await planner.Plan(request, parsed, cancel);
        var chosen = plan.Routes[Math.Clamp(route ?? 0, 0, plan.Routes.Count - 1)];
        string name = $"Foray {parsed.ToString().ToLowerInvariant()} {chosen.Length / Planner.MetersPerMile:0.0} mi";
        return Results.File(System.Text.Encoding.UTF8.GetBytes(Gpx.Write(name, chosen)), "application/gpx+xml", name.Replace(' ', '-') + ".gpx");
    }
    catch (CannotPlan e) { return Sorry(e); }
}).RequireRateLimiting("loops");

app.MapFallback("/api/{**rest}", () => Results.NotFound());
await app.PrepareAccounts();
app.Run();

static IResult Cached(HttpContext http, IResult result)
{
    http.Response.Headers.CacheControl = "public, max-age=3600";
    return result;
}

static IResult Sorry(CannotPlan e) => Results.Problem(e.Message, statusCode: StatusCodes.Status422UnprocessableEntity,
    title: "No route from there", extensions: new Dictionary<string, object?> { ["code"] = e.Code, ["suggestions"] = e.Suggestions });

static FileExtensionContentTypeProvider Types()
{
    var types = new FileExtensionContentTypeProvider();
    types.Mappings[".pbf"] = "application/x-protobuf";
    types.Mappings[".webmanifest"] = "application/manifest+json";
    return types;
}

// In the container the data sits beside the app; in development it's at the top of the repository.
static string FindData(string? configured, string root)
{
    if (!string.IsNullOrEmpty(configured)) return Path.GetFullPath(configured);
    for (var dir = new DirectoryInfo(root); dir is not null; dir = dir.Parent)
        if (File.Exists(Path.Combine(dir.FullName, "data", "graph.bin"))) return Path.Combine(dir.FullName, "data");
    throw new FileNotFoundException("data/graph.bin not found. Run pipeline/build.py, or set DataPath.");
}

public partial class Program;
