using System.Text.Json;

namespace Foray.Core.Anywhere;

/// <summary>Whether a person on foot may use a segment, from Overture's access_restrictions. Matches pipeline/access.py.</summary>
public static class Access
{
    // OSM "access=private" and similar arrive as: allowed, but only when recognized as one of these.
    private static readonly HashSet<string> Restricted = ["as_private", "as_employee", "as_student", "as_permitted", "as_customer"];

    /// <summary>The parts of a segment closed to walkers, as fractions of its length.</summary>
    public static List<(double From, double To)> Closed(string? json)
    {
        var closed = new List<(double, double)>();
        if (string.IsNullOrEmpty(json)) return closed;
        using var doc = JsonDocument.Parse(json);
        if (doc.RootElement.ValueKind != JsonValueKind.Array) return closed;

        var general = new List<(bool Closed, (double, double) Span)>();
        var foot = new List<(bool Closed, (double, double) Span)>();
        foreach (var rule in doc.RootElement.EnumerateArray())
        {
            var when = rule.TryGetProperty("when", out var w) && w.ValueKind == JsonValueKind.Object ? w : default;
            // As in Python, an empty list or string counts as absent.
            bool Has(string name) => when.ValueKind == JsonValueKind.Object && when.TryGetProperty(name, out var v) && v.ValueKind switch
            {
                JsonValueKind.Array => v.GetArrayLength() > 0, JsonValueKind.String => v.GetString() is { Length: > 0 },
                JsonValueKind.Object => v.EnumerateObject().Any(), JsonValueKind.Null or JsonValueKind.Undefined or JsonValueKind.False => false, _ => true,
            };
            if (Has("vehicle") || Has("heading") || Has("during")) continue;
            var modes = Has("mode") ? when.GetProperty("mode").EnumerateArray().Select(m => m.GetString()).ToList() : null;
            if (modes is { Count: > 0 } && !modes.Contains("foot")) continue;
            bool restricted = Has("recognized") && when.GetProperty("recognized").EnumerateArray().Any(r => Restricted.Contains(r.GetString() ?? ""));
            bool isClosed = (rule.TryGetProperty("access_type", out var t) ? t.GetString() : null) == "denied" || restricted;
            var span = rule.TryGetProperty("between", out var b) && b.ValueKind == JsonValueKind.Array && b.GetArrayLength() == 2
                ? (b[0].GetDouble(), b[1].GetDouble()) : (0.0, 1.0);
            (modes is { Count: > 0 } ? foot : general).Add((isClosed, span));
        }

        closed.AddRange(foot.Where(f => f.Closed).Select(f => f.Span));
        var opened = foot.Where(f => !f.Closed).Select(f => f.Span).ToList();
        foreach (var (isClosed, span) in general)
            if (isClosed) closed.AddRange(Subtract(span, opened));
        return closed;
    }

    private static List<(double, double)> Subtract((double, double) span, List<(double, double)> holes)
    {
        var parts = new List<(double A, double B)> { span };
        foreach (var (lo, hi) in holes)
        {
            var next = new List<(double, double)>();
            foreach (var (a, b) in parts)
            {
                if (hi <= a || lo >= b) { next.Add((a, b)); continue; }
                if (a < lo) next.Add((a, lo));
                if (hi < b) next.Add((hi, b));
            }
            parts = next;
        }
        return parts;
    }

    /// <summary>True if any meaningful part of the stretch a..b is closed.</summary>
    public static bool IsClosed(double a, double b, List<(double From, double To)> closed) =>
        closed.Any(c => Math.Min(b, c.To) - Math.Max(a, c.From) > 1e-6);
}
