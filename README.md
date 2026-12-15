# Foray

**Choose a distance and what you want to find, and get a walking or running loop through the most promising parts of Omaha.**

Foray has three modes (Mushrooms, Berries and Scenic) and is built entirely on [Overture Maps](https://overturemaps.org/) data.

**Try it: [foray.ashleybayliss.com](https://foray.ashleybayliss.com/)**

![Foray showing a 4.2 mile berry loop around Zorinsky Lake, with numbered spots and shaded woodland edge](docs/screenshots/desktop-berries.png)

| Phone | Mushrooms, dark theme |
|---|---|
| <img src="docs/screenshots/phone-mushrooms.png" width="240" alt="Foray on a phone"> | <img src="docs/screenshots/desktop-dark.png" width="560" alt="A mushroom loop in Fontenelle Forest"> |

## Why I chose this

I wanted something an average person would use, and something I'd be happy with however the assessment went. Of all the ideas, these two could help me enjoy any area I go to: a scavenging map, and a running route with sights along the way.

Running-route planners already exist, and the one I tried sent me down a road with no sidewalk. A scavenging map on its own doesn't tell you how to spend an afternoon. Together they answer one question: *where should I go, and what will I find interesting on the way?*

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

## Does it work?

**Scores match local knowledge.** I named areas that should score well or badly, and `pipeline/evaluate.py` checks them. Average scores, from 0 to 1:

| Area | Mushrooms | Berries | Scenic |
|---|---|---|---|
| Fontenelle Forest | **0.65** | 0.07 | 0.55 |
| Zorinsky Lake | 0.39 | 0.30 | 0.53 |
| Chalco Hills | 0.19 | **0.35** | 0.34 |
| Keystone Trail | 0.06 | 0.03 | 0.36 |
| Downtown | 0.00 | 0.00 | 0.10 |
| Farmland | 0.00 | 0.00 | 0.03 |
| Residential land outside parks | 0.00 | 0.00 | 0.10 |

This shows the scoring behaves as intended. It doesn't prove anything grows there.

**Routes hold up.** Of 1,800 requests from random points on the network, 90% returned a true loop. The rest returned a labeled out-and-back or an explanation. Typical loops land within about 2% of the requested distance, with 3 to 5% on streets that have no mapped sidewalk. Median planning time was 80 ms on my desktop, and 95% finished within 0.7 seconds.

**A trap worth knowing about:** Overture's land cover includes simplified copies for zoomed-out maps. Counting them all made downtown Omaha look 91% forested. Using only the detailed version brought it to 0%.

## Trade-offs and cuts

- **Land is excluded by default.** Overture doesn't say who owns land. Foraging scores only count inside mapped parks, protected areas and recreation grounds. This misses some good spots, but is much less likely to send someone onto private property.
- **Habitat, not finds.** The data has no species, soil, season or rainfall, so Foray says "promising habitat" and never promises a find.
- **One metro area, done properly,** instead of everywhere done roughly.
- **Cut:** accounts, turn-by-turn navigation, AI chat, live conditions and the Iowa side of the metro.

## Known limits

- A mapped park isn't proof that the public may enter or that foraging is allowed. Check with the land manager.
- "No mapped sidewalk" can mean there isn't one, or that nobody has mapped it yet.
- **Never eat anything you can't identify with certainty.** Foray can't tell you what's edible.

## Run it

Needs the .NET 10 SDK and Node 24. The processed Omaha data is in the repository, so nothing else has to be downloaded.

```bash
cd src/Foray.Web/client && npm ci && npm run build && cd -
dotnet run --project src/Foray.Web --no-launch-profile --urls http://localhost:5210
```

<details>
<summary>Tests, data rebuild and deployment</summary>

```bash
# Tests
dotnet test tests/Foray.Tests
python -m pytest pipeline/tests
(cd src/Foray.Web/client && npm test && npx playwright install chromium && npm run e2e)
dotnet run -c Release --project tests/Foray.Bench     # the 1,800-request check

# Rebuild the data from Overture (up to about 370 MB)
cd pipeline && pip install -r requirements.txt
python download.py && python build.py && python tiles.py && python evaluate.py
python evaluate.py 41.2345,-96.1234                   # score your own spots; nothing is saved
```

Every scoring number is in [`pipeline/weights.json`](pipeline/weights.json).

**Deployment:** Docker Compose behind a Cloudflare Tunnel on my Linux PC. Copy `deploy/.env.example` to `deploy/.env`, add the tunnel token, and run `docker compose up -d --build` in `deploy/`. `deploy/update.sh` pulls and rebuilds. `deploy/install-arch.sh` wraps those steps for a fresh Arch machine, but I haven't used it: Docker was already set up on mine. The image also runs on any host that takes a Dockerfile (port 8080, about 125 MB of memory).

| Folder | What's inside |
|---|---|
| `pipeline/` | Extraction, scoring and map tiles (Python, DuckDB) |
| `src/Foray.Core/` | Route engine (C#, no dependencies) |
| `src/Foray.Web/` | API and the map interface (ASP.NET Core, TypeScript, MapLibre) |
| `data-check/` | The first look at the data, before anything was built |

</details>

## Data and licenses

See [DATA_LICENSE.md](DATA_LICENSE.md). Map data © OpenStreetMap contributors, Overture Maps Foundation and ESA WorldCover.
