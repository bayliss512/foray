using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace Foray.Web.Accounts;

public sealed record Credentials(string? Username, string? Password);

public sealed record PinInput(double Lat, double Lon, string? Name, string? Note, string? Kind);

public sealed record PinView(int Id, double Lat, double Lon, string Name, string Note, string Kind, DateTime SavedAt);

/// <summary>
/// Sign-in and saved pins. Pins work without an account: the first one gives the browser a cookie that identifies
/// it, and signing in moves its pins to the account.
/// </summary>
public static class AccountEndpoints
{
    private const string GuestCookie = "foray_guest", StampClaim = "foray:stamp";
    private const int MostPins = 500;
    private static readonly TimeSpan GuestLife = TimeSpan.FromDays(365);
    public static readonly string[] PinKinds = ["spot", "mushroom", "berry", "view", "parking", "camp"];

    public static void AddAccounts(this WebApplicationBuilder builder)
    {
        // Read when first used rather than here, so tests can point each run at its own folder.
        static string State(IServiceProvider s)
        {
            string path = s.GetRequiredService<IConfiguration>()["StatePath"] is { Length: > 0 } set ? set
                : Path.Combine(s.GetRequiredService<IWebHostEnvironment>().ContentRootPath, "state");
            return Directory.CreateDirectory(path).FullName;
        }
        builder.Services.AddDbContext<AccountsDb>((s, o) => o.UseSqlite($"Data Source={Path.Combine(State(s), "foray.db")}"));
        builder.Services.AddScoped<UserService>();
        builder.Services.AddSingleton(TimeProvider.System);
        // Kept beside the database, so restarts and upgrades don't sign everyone out.
        builder.Services.AddDataProtection().SetApplicationName("Foray");
        builder.Services.AddOptions<Microsoft.AspNetCore.DataProtection.KeyManagement.KeyManagementOptions>().Configure<IServiceProvider>((o, s) =>
            o.XmlRepository = new Microsoft.AspNetCore.DataProtection.Repositories.FileSystemXmlRepository(
                new DirectoryInfo(Path.Combine(State(s), "keys")), s.GetRequiredService<ILoggerFactory>()));
        builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
        {
            o.Cookie.Name = "foray_auth";
            o.Cookie.HttpOnly = true;
            // Strict would sign people out when they follow a shared link. Lax still withholds the cookie from other sites' POSTs.
            o.Cookie.SameSite = SameSiteMode.Lax;
            o.ExpireTimeSpan = TimeSpan.FromDays(30);
            o.SlidingExpiration = true;
            o.Events.OnValidatePrincipal = async c =>
            {
                var db = c.HttpContext.RequestServices.GetRequiredService<AccountsDb>();
                int? id = UserId(c.Principal);
                string? stamp = c.Principal?.FindFirstValue(StampClaim);
                if (id is null || !await db.Users.AnyAsync(u => u.Id == id && u.SecurityStamp == stamp))
                {
                    c.RejectPrincipal();
                    await c.HttpContext.SignOutAsync();
                }
            };
        });
    }

    public static async Task PrepareAccounts(this WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AccountsDb>();
        await db.Database.EnsureCreatedAsync();
        // A browser that hasn't saved anything in a year has lost its cookie, so nobody can reach those pins.
        var old = DateTime.UtcNow - GuestLife;
        await db.Pins.Where(p => p.Guest != null && !db.Pins.Any(q => q.Guest == p.Guest && q.SavedAt > old)).ExecuteDeleteAsync();
    }

    public static void MapAccounts(this WebApplication app)
    {
        app.MapGet("/api/me", async (HttpContext http, AccountsDb db) =>
            Results.Ok(new { user = http.User.Identity?.Name, pins = await Views(Mine(http, db)) }));

        app.MapPost("/api/account/register", async (Credentials c, HttpContext http, AccountsDb db, UserService users) =>
        {
            if ((UserService.ValidateUsername(c.Username) ?? UserService.ValidatePassword(c.Password)) is { } wrong) return Refuse(wrong);
            if (await users.Create(c.Username!, c.Password!) is not { } user) return Refuse("That username is taken.");
            return await Enter(http, db, user);
        }).RequireRateLimiting("auth");

        app.MapPost("/api/account/login", async (Credentials c, HttpContext http, AccountsDb db, UserService users) =>
        {
            if (string.IsNullOrWhiteSpace(c.Username) || string.IsNullOrEmpty(c.Password) || c.Password.Length > 256) return Refuse("Enter your username and password.");
            var result = await users.Login(c.Username, c.Password);
            return result.User is { } user ? await Enter(http, db, user) : Refuse(result.Failure == LoginFailure.LockedOut
                ? "Too many attempts, so this account is locked for 15 minutes." : "That username and password don't match.");
        }).RequireRateLimiting("auth");

        app.MapPost("/api/account/logout", async (HttpContext http) => { await http.SignOutAsync(); return Results.NoContent(); });

        app.MapPost("/api/account/delete", async (Credentials c, HttpContext http, UserService users) =>
        {
            if (UserId(http.User) is not { } id) return Results.Unauthorized();
            if (!await users.Delete(id, c.Password ?? "")) return Refuse("That password isn't right.");
            await http.SignOutAsync();
            return Results.NoContent();
        }).RequireRateLimiting("auth");

        app.MapPost("/api/pins", async (PinInput input, HttpContext http, AccountsDb db, TimeProvider clock) =>
        {
            if (Check(input) is { } wrong) return Refuse(wrong);
            if (await Mine(http, db).CountAsync() >= MostPins) return Refuse($"You can keep up to {MostPins} pins. Remove one first.");
            var pin = new Pin { SavedAt = clock.GetUtcNow().UtcDateTime, UserId = UserId(http.User) };
            if (pin.UserId is null) pin.Guest = GuestKey(http) ?? NewGuest(http);
            Fill(pin, input);
            db.Pins.Add(pin);
            await db.SaveChangesAsync();
            return Results.Ok(View(pin));
        }).RequireRateLimiting("pins");

        app.MapPut("/api/pins/{id:int}", async (int id, PinInput input, HttpContext http, AccountsDb db) =>
        {
            if (Check(input) is { } wrong) return Refuse(wrong);
            if (await Mine(http, db).FirstOrDefaultAsync(p => p.Id == id) is not { } pin) return Results.NotFound();
            Fill(pin, input);
            await db.SaveChangesAsync();
            return Results.Ok(View(pin));
        }).RequireRateLimiting("pins");

        app.MapDelete("/api/pins/{id:int}", async (int id, HttpContext http, AccountsDb db) =>
            await Mine(http, db).Where(p => p.Id == id).ExecuteDeleteAsync() == 1 ? Results.NoContent() : Results.NotFound()).RequireRateLimiting("pins");
    }

    /// <summary>Only ever the caller's own pins. Every pin query starts here.</summary>
    private static IQueryable<Pin> Mine(HttpContext http, AccountsDb db)
    {
        if (UserId(http.User) is { } id) return db.Pins.Where(p => p.UserId == id);
        string? guest = GuestKey(http);
        return db.Pins.Where(p => guest != null && p.Guest == guest);
    }

    private static async Task<IResult> Enter(HttpContext http, AccountsDb db, User user)
    {
        if (GuestKey(http) is { } guest)
        {
            await db.Pins.Where(p => p.Guest == guest).ExecuteUpdateAsync(s => s.SetProperty(p => p.UserId, user.Id).SetProperty(p => p.Guest, (string?)null));
            http.Response.Cookies.Delete(GuestCookie);
        }
        var identity = new ClaimsIdentity([new(ClaimTypes.NameIdentifier, user.Id.ToString()), new(ClaimTypes.Name, user.Username),
            new(StampClaim, user.SecurityStamp)], CookieAuthenticationDefaults.AuthenticationScheme);
        await http.SignInAsync(new ClaimsPrincipal(identity), new AuthenticationProperties { IsPersistent = true });
        return Results.Ok(new { user = user.Username, pins = await Views(db.Pins.Where(p => p.UserId == user.Id)) });
    }

    private static int? UserId(ClaimsPrincipal? who) => int.TryParse(who?.FindFirstValue(ClaimTypes.NameIdentifier), out int id) ? id : null;

    private static string? GuestKey(HttpContext http) =>
        http.Request.Cookies[GuestCookie] is { Length: 64 } token ? Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(token))) : null;

    private static string NewGuest(HttpContext http)
    {
        string token = RandomNumberGenerator.GetHexString(64);
        http.Response.Cookies.Append(GuestCookie, token, new CookieOptions
        {
            HttpOnly = true, SameSite = SameSiteMode.Lax, Secure = http.Request.IsHttps, MaxAge = GuestLife, IsEssential = true,
        });
        return Convert.ToHexString(SHA256.HashData(Encoding.ASCII.GetBytes(token)));
    }

    private static string? Check(PinInput p) =>
        !double.IsFinite(p.Lat) || !double.IsFinite(p.Lon) || p.Lat is < -90 or > 90 || p.Lon is < -180 or > 180 ? "That isn't a place on the map."
        : string.IsNullOrWhiteSpace(p.Name) ? "Give the pin a name."
        : p.Name.Length > 80 ? "Pin names can be up to 80 characters."
        : p.Note?.Length > 1000 ? "Notes can be up to 1,000 characters."
        : !PinKinds.Contains(p.Kind) ? "Choose one of the pin icons." : null;

    private static void Fill(Pin pin, PinInput input) =>
        (pin.Lat, pin.Lon, pin.Name, pin.Note, pin.Kind) = (input.Lat, input.Lon, input.Name!.Trim(), input.Note?.Trim() ?? "", input.Kind!);

    private static PinView View(Pin p) => new(p.Id, p.Lat, p.Lon, p.Name, p.Note, p.Kind, p.SavedAt);

    private static async Task<List<PinView>> Views(IQueryable<Pin> pins) => [.. (await pins.AsNoTracking().OrderByDescending(p => p.Id).ToListAsync()).Select(View)];

    private static IResult Refuse(string why) => Results.Json(new { code = "refused", detail = why }, statusCode: StatusCodes.Status422UnprocessableEntity);
}
