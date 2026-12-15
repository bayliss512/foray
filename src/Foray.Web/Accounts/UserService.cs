using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace Foray.Web.Accounts;

public enum LoginFailure { None, InvalidCredentials, LockedOut }

public sealed record LoginResult(User? User, LoginFailure Failure);

/// <summary>
/// Accounts and passwords, ported from NummyBites: PBKDF2, lockout and a security stamp. Foray keeps no email
/// address, so there is no password reset.
/// </summary>
public sealed partial class UserService(AccountsDb db, TimeProvider clock)
{
    private const int SaltSize = 16, HashSize = 32;
    /// <summary>OWASP's recommendation for PBKDF2-HMAC-SHA256.</summary>
    public const int Iterations = 600_000;
    public const int MaxFailedLogins = 5;
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(15);

    // Verified against when the username doesn't exist, so a miss costs the same time as a hit.
    private static readonly string DummyHash = HashPassword("dummy-password-for-timing-1");

    private DateTime Now => clock.GetUtcNow().UtcDateTime;

    [GeneratedRegex("^[A-Za-z0-9._-]{3,32}$")]
    private static partial Regex UsernamePattern();

    public static string? ValidateUsername(string? username) =>
        username is not null && UsernamePattern().IsMatch(username.Trim()) ? null
        : "Usernames are 3 to 32 characters: letters, numbers, dots, dashes or underscores.";

    public static string? ValidatePassword(string? password) => password switch
    {
        null or { Length: < 8 } => "Passwords need at least 8 characters.",
        { Length: > 256 } => "Passwords can be up to 256 characters.",
        _ when !password.Any(char.IsLetter) || !password.Any(char.IsDigit) => "Passwords need at least one letter and one number.",
        _ => null,
    };

    /// <summary>Null if the name is already taken.</summary>
    public async Task<User?> Create(string username, string password)
    {
        username = username.Trim();
        if (await db.Users.AnyAsync(u => u.Username == username)) return null;
        var user = new User { Username = username, PasswordHash = HashPassword(password), SecurityStamp = NewStamp(), CreatedAt = Now };
        db.Users.Add(user);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException)  // two people took the name at the same moment
        {
            db.Entry(user).State = EntityState.Detached;
            return null;
        }
        return user;
    }

    /// <summary>After <see cref="MaxFailedLogins"/> misses in a row, the account locks for a while even for the right password.</summary>
    public async Task<LoginResult> Login(string username, string password)
    {
        username = username.Trim();
        var user = await db.Users.FirstOrDefaultAsync(u => u.Username == username);
        if (user is null)
        {
            VerifyPassword(password, DummyHash);
            return new(null, LoginFailure.InvalidCredentials);
        }
        if (user.LockoutUntil > Now) return new(null, LoginFailure.LockedOut);
        if (!VerifyPassword(password, user.PasswordHash))
        {
            if (++user.FailedLogins >= MaxFailedLogins)
            {
                user.LockoutUntil = Now + LockoutDuration;
                user.FailedLogins = 0;
            }
            await db.SaveChangesAsync();
            return new(null, user.LockoutUntil > Now ? LoginFailure.LockedOut : LoginFailure.InvalidCredentials);
        }
        user.FailedLogins = 0;
        user.LockoutUntil = null;
        if (!user.PasswordHash.StartsWith($"{Iterations}.", StringComparison.Ordinal)) user.PasswordHash = HashPassword(password);
        await db.SaveChangesAsync();
        return new(user, LoginFailure.None);
    }

    /// <summary>Removes the account and, through the database, every pin it owns.</summary>
    public async Task<bool> Delete(int id, string password)
    {
        var user = await db.Users.FindAsync(id);
        if (user is null || !VerifyPassword(password, user.PasswordHash)) return false;
        db.Users.Remove(user);
        await db.SaveChangesAsync();
        return true;
    }

    private static string NewStamp() => Guid.NewGuid().ToString("N");

    public static string HashPassword(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, HashSize);
        return $"{Iterations}.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(hash)}";
    }

    public static bool VerifyPassword(string password, string stored)
    {
        var parts = stored.Split('.');
        if (parts.Length != 3 || !int.TryParse(parts[0], out int iterations)) return false;
        var expected = Convert.FromBase64String(parts[2]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, Convert.FromBase64String(parts[1]), iterations, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }
}
