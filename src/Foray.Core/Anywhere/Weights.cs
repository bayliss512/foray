using System.Text.Json;

namespace Foray.Core.Anywhere;

/// <summary>The scoring numbers in data/weights.json, shared with the Python pipeline.</summary>
public sealed record Weights(double SampleEvery,
    double MushroomWoodWithin, double MushroomWaterWithin, double DryWood, double WoodNearWater,
    double BerryWoodWithin, double BerryOpenWithin, double Edge, double MappedScrubBonus,
    double ScenicWaterWithin, double ScenicWater, double ScenicPark, double ScenicTrees, double ScenicOffStreet, double SightWithin, double ScenicSight)
{
    public static Weights Load(string path)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(path));
        var r = doc.RootElement;
        double N(string group, string name) => r.GetProperty(group).GetProperty(name).GetDouble();
        return new Weights(r.GetProperty("sample_every").GetDouble(),
            N("mushrooms", "wood_within"), N("mushrooms", "water_within"), N("mushrooms", "dry_wood"), N("mushrooms", "wood_near_water"),
            N("berries", "wood_within"), N("berries", "open_within"), N("berries", "edge"), N("berries", "mapped_scrub_bonus"),
            N("scenic", "water_within"), N("scenic", "water"), N("scenic", "park"), N("scenic", "trees"), N("scenic", "off_street"),
            N("scenic", "sight_within"), N("scenic", "sight"));
    }

    /// <summary>Three scores from yes/no facts about one point. Matches combine() in pipeline/score.py.</summary>
    public (double Mushrooms, double Berries, double Scenic) Combine(bool eligible, bool woodClose, bool woodNear, bool openNear,
        bool scrub, bool stream, bool water, bool park, bool offStreet, bool sight)
    {
        double mushrooms = woodClose && eligible ? (stream ? WoodNearWater : DryWood) : 0;
        double berries = woodNear && openNear && eligible ? Edge + MappedScrubBonus * (scrub ? 1 : 0) : 0;
        double scenic = ScenicWater * B(water) + ScenicPark * B(park) + ScenicTrees * B(woodClose) + ScenicOffStreet * B(offStreet) + ScenicSight * B(sight);
        return (Math.Clamp(mushrooms, 0, 1), Math.Clamp(berries, 0, 1), Math.Clamp(scenic, 0, 1));
        static double B(bool b) => b ? 1 : 0;
    }
}
