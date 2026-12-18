using System.Globalization;
using Foray.Core;

namespace Foray.Web;

/// <summary>
/// Roughly where a visitor is, so the map can open there. Cloudflare works it out from their IP address and adds it
/// to each request (Rules > Settings > "Add visitor location headers"). Foray asks no one else and keeps nothing.
/// </summary>
public static class Visitor
{
    /// <summary>Rounded to a tenth of a degree, about the size of a city. Null when it isn't known.</summary>
    public static GeoPoint? Near(IHeaderDictionary headers) =>
        Read(headers["cf-iplatitude"], 90) is { } lat && Read(headers["cf-iplongitude"], 180) is { } lon ? new GeoPoint(lat, lon) : null;

    private static double? Read(string? text, double most) =>
        double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out double value) && Math.Abs(value) <= most ? Math.Round(value, 1) : null;
}
