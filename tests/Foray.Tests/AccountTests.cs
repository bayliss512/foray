using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Foray.Tests;

public class AccountTests(ForayApp app) : IClassFixture<ForayApp>
{
    private static int _people;
    private static string NewName() => $"tester{Interlocked.Increment(ref _people)}";
    private const string Password = "only-for-tests-1";

    private static object Pin(string name) => new { lat = 41.2, lon = -96.0, name, note = "", kind = "mushroom" };
    private static async Task<JsonElement> Me(HttpClient http) => await http.GetFromJsonAsync<JsonElement>("/api/me");
    private static async Task<List<string>> Pins(HttpClient http) =>
        [.. (await Me(http)).GetProperty("pins").EnumerateArray().Select(p => p.GetProperty("name").GetString()!)];
    private static Task<HttpResponseMessage> Enter(HttpClient http, string how, string username, string password = Password) =>
        http.PostAsJsonAsync($"/api/account/{how}", new { username, password });

    [Fact]
    public async Task Pins_work_without_an_account_and_stay_private()
    {
        HttpClient one = app.CreateClient(), other = app.CreateClient();
        var saved = await (await one.PostAsJsonAsync("/api/pins", Pin("Morel slope"))).Content.ReadFromJsonAsync<JsonElement>();
        int id = saved.GetProperty("id").GetInt32();
        Assert.Equal(["Morel slope"], await Pins(one));
        Assert.Empty(await Pins(other));
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"/api/pins/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await other.PutAsJsonAsync($"/api/pins/{id}", Pin("Mine now"))).StatusCode);
        (await one.PutAsJsonAsync($"/api/pins/{id}", Pin("Renamed"))).EnsureSuccessStatusCode();
        Assert.Equal(["Renamed"], await Pins(one));
        (await one.DeleteAsync($"/api/pins/{id}")).EnsureSuccessStatusCode();
        Assert.Empty(await Pins(one));
    }

    [Fact]
    public async Task Signing_up_keeps_this_browsers_pins_and_signing_in_brings_them_elsewhere()
    {
        HttpClient home = app.CreateClient(), phone = app.CreateClient();
        string name = NewName();
        await home.PostAsJsonAsync("/api/pins", Pin("Before"));
        (await Enter(home, "register", name)).EnsureSuccessStatusCode();
        await home.PostAsJsonAsync("/api/pins", Pin("After"));
        await phone.PostAsJsonAsync("/api/pins", Pin("On the phone"));
        (await Enter(phone, "login", name.ToUpperInvariant())).EnsureSuccessStatusCode();
        Assert.Equal(["After", "Before", "On the phone"], (await Pins(phone)).Order());

        (await home.PostAsync("/api/account/logout", null)).EnsureSuccessStatusCode();
        Assert.Equal(JsonValueKind.Null, (await Me(home)).GetProperty("user").ValueKind);
        Assert.Empty(await Pins(home));
    }

    [Fact]
    public async Task Five_wrong_passwords_lock_the_account()
    {
        string name = NewName();
        (await Enter(app.CreateClient(), "register", name)).EnsureSuccessStatusCode();
        var http = app.CreateClient();
        for (int i = 0; i < 5; i++) Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Enter(http, "login", name, "wrong-password-1")).StatusCode);
        Assert.Contains("locked", await (await Enter(http, "login", name)).Content.ReadAsStringAsync());
    }

    [Theory]
    [InlineData("ab", Password)]
    [InlineData("has spaces", Password)]
    [InlineData("shortpass", "a1")]
    [InlineData("nodigits", "only-letters-here")]
    public async Task Weak_sign_ups_are_refused(string name, string password) =>
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await Enter(app.CreateClient(), "register", name, password)).StatusCode);

    [Fact]
    public async Task Deleting_an_account_needs_its_password_and_removes_everything()
    {
        var http = app.CreateClient();
        string name = NewName();
        await Enter(http, "register", name);
        await http.PostAsJsonAsync("/api/pins", Pin("Gone soon"));
        Assert.Equal(HttpStatusCode.UnprocessableEntity, (await http.PostAsJsonAsync("/api/account/delete", new { password = "wrong-password-1" })).StatusCode);
        (await http.PostAsJsonAsync("/api/account/delete", new { password = Password })).EnsureSuccessStatusCode();
        (await Enter(http, "register", name)).EnsureSuccessStatusCode();  // the name is free again, and nothing is left behind
        Assert.Empty(await Pins(http));
    }

    [Fact]
    public async Task Bad_pins_are_refused()
    {
        var http = app.CreateClient();
        foreach (var bad in new object[] { new { lat = 95, lon = -96, name = "x", kind = "spot" }, new { lat = 41, lon = -96, name = " ", kind = "spot" },
            new { lat = 41, lon = -96, name = new string('x', 81), kind = "spot" }, new { lat = 41, lon = -96, name = "x", kind = "treasure" } })
            Assert.Equal(HttpStatusCode.UnprocessableEntity, (await http.PostAsJsonAsync("/api/pins", bad)).StatusCode);
    }
}
