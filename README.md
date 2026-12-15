# Foray

**Choose a distance and what you want to find, and get a walking or running loop through the most promising parts of Omaha.**

Foray has three modes (Mushrooms, Berries and Scenic) and is built entirely on [Overture Maps](https://overturemaps.org/) data.

<!-- RESULTS -->

## Why I chose this

I wanted something an average person would use, and something I'd be glad to have built whatever happened with the assessment. I like finding things outdoors, and I like a run that goes somewhere interesting. Both need the same thing: a good route through the right kind of land.

Plain running-route planners already exist. The one I tried sent me down a road with no sidewalk. Foraging maps show where habitat is, but not how to turn it into an outing. Foray joins the two.

## Who contributed what

I used Claude throughout, and **Claude wrote the code**. The direction, the decisions and the final call on every idea were mine. I wrote down my own ideas before seeing any of Claude's so that neither list would bias the other.

| My ideas and decisions | Claude's contributions |
|---|---|
| A morel hunting and scavenging map | Scoring broad habitat instead of claiming to predict morels |
| A running planner with tailored sights and stops | Framing it as a set-distance loop that explains itself |
| **Combining those two into one excursion planner** | One route engine with different scoring per mode |
| Seeing that shrub and forest data could guide scavenging | The specific rules: forest edge for berries, woods near water for mushrooms |
| Finding a competing planner and its no-sidewalk flaw | Sidewalk matching and the "no mapped sidewalk" figure |
| Requiring that an average citizen would use it | Scoring every idea against that requirement |
| Choosing Omaha, and naming downtown, private farmland and private residential land as areas that should score badly | Excluding land by default, and showing habitat separately from permission |
| Choosing the name, stack, modes, visual style and hosting | Suggesting the name and the options I chose from; the code, tests and build plan |

Claude named the four places used to check the scoring (Fontenelle Forest, Zorinsky Lake, Chalco Hills and the Keystone Trail). I'd been about to name the same ones.

### Ideas we rejected

| Idea | Whose | Who rejected it | Why |
|---|---|---|---|
| Plain running planner | Mine | Me | Already exists |
| Population gradient map | Mine | Me | Density maps exist, and this data isn't the best source |
| Flood potential | Mine | Claude | Overture has no land elevation, so it could mislead people |
| Exact morel prediction | Mine | Claude | No tree species, soil or weather data |
| Road failure analysis | Claude's | Me | Planners likely have tools for it, and few citizens would use it |
| Errand optimizer, "what can I reach?" | Claude's, the first built on my routing and destination ideas | Me | Google Maps does most of it, with live traffic |
| Shade routing | Claude's | Me | Not enough interest |

## How it works

1. **Extract.** Python and DuckDB pull Douglas and Sarpy counties from Overture's public GeoParquet files.
2. **Score.** Every stretch of path gets a Mushrooms, Berries and Scenic score from the land cover, water, parks and sights around it.
3. **Route.** A C# engine builds loops of the requested length, favoring high scores and avoiding repeated streets and roads with no mapped sidewalk.
4. **Explain.** Each loop says what it passes and why each spot was picked.

Overture themes used: transportation, base (land, land cover, land use, water, infrastructure), places, buildings and divisions. The basemap is also built from Overture, so no other map service is involved.

## Trade-offs and cuts

- **Land is excluded by default.** Overture doesn't say who owns land. Foraging scores only count inside mapped parks, protected areas and recreation grounds. This misses some good spots, but is much less likely to send someone onto private property.
- **Habitat, not finds.** The data has no species, soil, season or rainfall, so Foray says "promising habitat" and never promises a find.
- **One metro area, done properly,** instead of everywhere done roughly.
- **Cut:** accounts, turn-by-turn navigation, AI chat, live conditions and the Iowa side of the metro.

## Known limits

- A mapped park isn't proof that the public may enter or that foraging is allowed. Check with the land manager.
- "No mapped sidewalk" can mean there isn't one, or that nobody has mapped it yet.
- **Never eat anything you can't identify with certainty.** Foray can't tell you what's edible.

<!-- RUN -->

## Data and licenses

See [DATA_LICENSE.md](DATA_LICENSE.md). Map data © OpenStreetMap contributors, Overture Maps Foundation and ESA WorldCover.
