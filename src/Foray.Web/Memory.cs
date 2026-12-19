namespace Foray.Web;

/// <summary>Something that holds data it can let go of when memory runs short.</summary>
public interface ITrimmable
{
    /// <summary>Let go of what hasn't been used lately. Urgent means the machine itself is short of memory.</summary>
    void Trim(bool urgent);
}

/// <summary>
/// How much memory Foray keeps for networks and tiles it can fetch again, sized to the machine or container it runs
/// in rather than a fixed number: a fifth of what's available by default, or MemoryBudgetMegabytes if set.
/// </summary>
public sealed class MemoryBudget
{
    private const long Megabyte = 1_000_000, Least = 256 * Megabyte, Most = 8_000 * Megabyte;

    public MemoryBudget(IConfiguration config)
    {
        // The container's limit if it has one, otherwise the machine's memory.
        long available = GC.GetGCMemoryInfo().TotalAvailableMemoryBytes;
        long? set = config.GetValue<long?>("MemoryBudgetMegabytes");
        Total = set is > 0 ? set.Value * Megabyte : Math.Clamp(available > 0 ? available / 5 : 2_000 * Megabyte, Least, Most);
    }

    public long Total { get; }
    /// <summary>Built walking networks get this much; downloaded tiles get the rest.</summary>
    public long Areas => Total / 2;
    public long Tiles => Total - Areas;

    /// <summary>Whether the machine is nearly out of memory, going by the last garbage collection.</summary>
    public static bool Short()
    {
        var info = GC.GetGCMemoryInfo();
        return info.HighMemoryLoadThresholdBytes > 0 && info.MemoryLoadBytes >= info.HighMemoryLoadThresholdBytes;
    }
}

/// <summary>Every half minute, has the caches let go of what's gone unused, and more if the machine is short of memory.</summary>
public sealed class MemoryWatch(IEnumerable<ITrimmable> holders, ILogger<MemoryWatch> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        while (await timer.WaitForNextTickAsync(stop))
        {
            bool urgent = MemoryBudget.Short();
            if (urgent) log.LogWarning("Memory is short; letting go of cached networks and tiles");
            foreach (var holder in holders) holder.Trim(urgent);
        }
    }
}
