using Microsoft.EntityFrameworkCore;

namespace Foray.Web.Accounts;

public sealed class User
{
    public int Id { get; set; }
    public string Username { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    /// <summary>Changes whenever every open session should end.</summary>
    public string SecurityStamp { get; set; } = "";
    public int FailedLogins { get; set; }
    public DateTime? LockoutUntil { get; set; }
    public DateTime CreatedAt { get; set; }
}

/// <summary>A place someone saved. It belongs to an account, or to a browser that hasn't signed in.</summary>
public sealed class Pin
{
    public int Id { get; set; }
    public int? UserId { get; set; }
    public User? User { get; set; }
    /// <summary>A hash of the browser's guest cookie, so a leaked database can't be used to pose as a guest.</summary>
    public string? Guest { get; set; }
    public double Lat { get; set; }
    public double Lon { get; set; }
    public string Name { get; set; } = "";
    public string Note { get; set; } = "";
    public string Kind { get; set; } = "";
    public DateTime SavedAt { get; set; }
}

public sealed class AccountsDb(DbContextOptions<AccountsDb> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<Pin> Pins => Set<Pin>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<User>(u =>
        {
            // NOCASE makes "Sam" and "sam" the same name for lookups and for the unique index.
            u.Property(x => x.Username).HasMaxLength(32).UseCollation("NOCASE");
            u.HasIndex(x => x.Username).IsUnique();
        });
        model.Entity<Pin>(p =>
        {
            p.HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
            p.HasIndex(x => x.UserId);
            p.HasIndex(x => x.Guest);
        });
    }
}
