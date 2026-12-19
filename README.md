# Foray

**A map of promising mushroom and berry ground, a guide to what grows in each part of the US, and a planner for walks to find it.**

Built on [Overture Maps](https://overturemaps.org/) data. The map, search, guide and route planning cover the whole country.

**Try it: [foray.ashleybayliss.com](https://foray.ashleybayliss.com/)**

![Foray's map, opened near a visitor, with a short welcome, promising mushroom ground shaded, and drawings marking mushrooms, woods and camps](docs/screenshots/desktop-map.png)

| A route | The field guide | Phone |
|---|---|---|
| <img src="docs/screenshots/desktop-route.png" width="400" alt="A mushroom loop in Fontenelle Forest, with its summary beside the map"> | <img src="docs/screenshots/desktop-guide.png" width="400" alt="The field guide listing mushrooms of the Pacific Northwest, with a photo of each and the months it's found"> | <img src="docs/screenshots/phone-route.png" width="150" alt="The same route on a phone"> |

## Why I decided to make this

My partner and I love hunting for morels, foraging in general, and going on walks in the woods. The hard part is always knowing where to go: which woods are worth the drive, and how to turn a few promising spots into a good walk. I wanted something that could help us enjoy any area we visit, and that other people who like being outdoors would use too.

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
| Wanting something everyday people would actually use | Weighing every idea against that |
| Choosing Omaha, and naming downtown, private farmland and private residential land as areas that should score badly | Excluding land by default, and showing habitat separately from permission |
| Choosing the name, stack, modes, visual style and hosting | Suggesting the name and the options I chose from; the code, tests and build plan |
| **The second version:** a national map, a regional guide, saved pins, parking, a right-click menu, layers, and a quieter field-manual panel that starts closed | How to do it: finding habitat in the browser, the tile pipeline, the guide's entries and how they're checked |
| Spotting that clicks moved the start, that a route couldn't be turned off, and that street-side path lines were wrong | Fixing those, and finding that Overture's ready-made tiles drop most roads and park types when zoomed out |
| Confirming that the mushroom map is fairly accurate around Omaha | |
| **The third look:** calling the second one corporate and lifeless, and asking for living artwork, softer colors, a plainer font, a sidebar that stands apart from the map, and far fewer numbers at once | The drawings (SVG, in `art.ts`), the forest palette, and folding a route down to two sentences |
| **Routes everywhere:** deciding the planner shouldn't stop at two counties, and that park edges should stay sharp at every zoom | Building walking networks on demand from Overture's map tiles, and checking them against the prebuilt one |

Claude suggested the four places used to check the scoring (Fontenelle Forest, Zorinsky Lake, Chalco Hills and the Keystone Trail). They were the same four I already had in mind.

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

## What it does

- **Opens where you are, on a map, not a form.** It uses your device's location if you've already allowed it, then the rough area Cloudflare gives for your IP address, then the whole country. None of it is stored. A location button beside the zoom controls shows a dot that follows you on a walk; the browser asks first, and the position never leaves the device. A short welcome says what's in season this month, offers three ways in and shows once. The side panel stays closed until something needs it, and details stay folded until asked for (designers call this progressive disclosure).
- **Shows where to look.** Promising ground is shaded or hatched, with adjustable strength. Icons mark the best spots, woods, camps, parking, food and restrooms.
- **Says what grows there.** 79 wild foods and poisonous look-alikes across 11 regions: mushrooms and truffles, berries and fruits, nuts and greens. Each has the months it's found, what it's mistaken for, whether it's poisonous, and how to cook or prepare it where that matters. Search finds them by name.
- **Stays out of the way.** Click Foray, or Hide on the route, to put a route away and just look at the map. Plan brings it back, and nothing moves the map unless you ask.
- **Plans a walk.** Choose a distance, then shape the route: pass through places, end somewhere else, or avoid an area or streets with no mapped sidewalk. Export it as GPX or share a link.
- **Suggests where to park,** from mapped lots and residential streets that meet a trail.
- **Keeps your pins.** Right-click, or press and hold, to save one. A cookie ties them to your browser, and an optional account carries them to other devices. Cloudflare counts visits with its cookie-free Web Analytics, so the site needs no cookie banner.

## How it works

1. **Extract.** Python and DuckDB pull the country's main roads and public land, and every path in Douglas and Sarpy counties, Nebraska, from Overture's public GeoParquet files.
2. **Score.** Every stretch of path gets a Mushrooms, Berries and Scenic score from the land cover, water, parks and sights around it.
3. **Route.** A C# engine builds loops of the requested length, favoring high scores and avoiding repeated streets and roads with no mapped sidewalk.
4. **Explain.** Each route says what it passes and why each spot was picked.

Those two counties have a prebuilt network, made from the full data. **Everywhere else, the server builds one on demand**: the first walk planned in an area reads Overture's ready-made map tiles around the start (from a couple of megabytes for a short walk in a suburb to tens of megabytes for 10 miles downtown), joins the paths back together where the tiles cut them, and scores them by the same rules. That takes about 1 to 6 seconds, and the network is kept for nearby walks. Kept networks and downloaded tiles share a memory budget (200 MB on the live site; a fifth of the machine's memory if not set), and are let go oldest first when it's full or the machine runs short. Downloaded tiles are also kept on disk, so the small memory cache rarely means fetching them from Overture again. The live container is capped at 1 GB: planning walks in eight cities in a row, it peaked at about 630 MB. Built from tiles around three Omaha parks, it matched the prebuilt network to within about 1% on path length, path types and scores.

The browser works out habitat shading as you pan, by the same rules, from land cover, water and public land tiles. The shading never has to be precomputed for the whole country. From zoom 11, it reads Overture's tiles one zoom deeper than it draws, because their zoomed-out tiles merge and drop small woods and streams. That costs about three times the tile downloads at those zooms, and the tiles are reused when you zoom in.

Overture themes used: transportation, base (land, land cover, land use, water, infrastructure), places, buildings and divisions. The map is built from Overture too, so no other map service is involved.

**The field guide is the one part that isn't Overture data,** because Overture has no species.

| Part | Source |
|---|---|
| Map, habitat, search, routes, parking and places | Overture |
| The guide's regions, months and sighting counts | Research-grade [iNaturalist](https://www.inaturalist.org/) sightings |
| The guide's photos | Public domain, from iNaturalist, and one from Wikimedia Commons |
| The guide's descriptions, look-alikes, edibility and cooking notes | Written by Claude, without a cited source or an expert's check |

## Does it work?

**Scores match local knowledge.** From what I know of Omaha, the mushroom map is fairly accurate. I've never found berries, so I can't vouch for that one. `pipeline/evaluate.py` also checks areas that should score well or badly. Average scores, from 0 to 1:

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

**Routes hold up.** Of 1,800 requests from random points on the network, 90% returned a true loop. The rest returned a labeled out-and-back or an explanation. Typical loops land within about 2% of the requested distance, with 3 to 5% on streets that have no mapped sidewalk. Median planning time was about 50 ms on my desktop, and 95% finished within about 0.3 seconds.

**Two traps worth knowing about:**

- Overture's land cover includes simplified copies for zoomed-out maps. Counting them all made downtown Omaha look 91% forested. Using only the detailed version brought it to 0%.
- Overture's ready-made map tiles drop most roads, and what kind of land each park is, until you zoom far in. Highways came out in pieces and most parks counted for nothing, so Foray builds its own national tiles for those zooms.
- Those tiles also squeeze land cover into a few dozen points per tile, so fields and woods outside Omaha looked like soft blobs. Foray builds its own land cover for the whole country from the detailed data: 6 GB at zooms 10 to 13, kept on disk outside Git, built in about half an hour on 28 cores.
- Overture lists marine sanctuaries as named protected areas, so Monterey Bay's shaded the ocean as public land. Protected areas named "Marine" are left out.

## Trade-offs and cuts

- **Land is excluded by default.** Overture doesn't say who owns land. Foraging scores only count inside mapped parks, protected areas and recreation grounds. This misses some good spots, but is much less likely to send someone onto private property.
- **Habitat, not finds.** The data has no species, soil or rainfall, so Foray says "promising ground" and never promises a find. The guide is kept separate from the map: it covers a region, not a spot.
- **Networks built on demand, instead of one national network.** A national walking network would need far more memory than my PC has. Building each area when it's first asked for costs a few seconds once, and Overture's tiles are rounded to about half a meter, which doesn't matter for a walk.
- **Close-up detail, and routes outside Douglas and Sarpy counties, come from Overture's own tiles.** Overture offers them for looking at the data, not for production, and removes each release after about 60 days. Foray switches to the newest release by itself, and falls back to its own zoomed-out map if they're unreachable. A busier site should host its own copy.
- **Accounts hold a username, a password and pins.** Not asking for an email means less to leak, but a lost password can't be reset.
- **Cut:** turn-by-turn navigation, AI chat, and live conditions.

## Known limits

- A mapped park isn't proof that the public may enter or that foraging is allowed. Check with the land manager.
- Suggested street parking is a guess from the kind of street. Overture has no parking rules, and no opening hours for businesses.
- "No mapped sidewalk" can mean there isn't one, or that nobody has mapped it yet.
- The guide's seasons follow when people post sightings, so they lean toward good weather and popular places.
- **Never eat anything you can't identify with certainty.** Foray can't tell you what's edible, and the guide isn't enough to identify anything.

## Run it

Needs the .NET 10 SDK and Node 24. The processed data is in the repository. Close-up map detail, and routes outside Douglas and Sarpy counties, need an internet connection.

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

# Rebuild the data from Overture (about 370 MB for Douglas and Sarpy counties)
cd pipeline && pip install -r requirements.txt
python download.py && python usmap.py && python build.py && python tiles.py && python evaluate.py
python usdetail.py                                    # national roads and public land; reads about 10 GB
python uslands.py                                     # sharp public land at zooms 8 to 12, into maps/ (outside Git)
python uslands.py --small                             # the smaller copy in data/, zooms 8 to 11
python uscover.py                                     # sharp land cover for the country into maps/: keeps 11 GB of source data and 6.5 GB of pieces in cache/, writes 6 GB
python photos.py && python guide.py                   # the guide, checked against iNaturalist
python evaluate.py 41.2345,-96.1234                   # score your own spots; nothing is saved
```

Every scoring number is in [`data/weights.json`](data/weights.json), which the pipeline and the server both read.

**Deployment:** Docker Compose behind a Cloudflare Tunnel on my Linux PC. Copy `deploy/.env.example` to `deploy/.env`, add the tunnel token, turn on "Add visitor location headers" in Cloudflare so the map can open near visitors, and run `docker compose up -d --build` in `deploy/`. `deploy/update.sh` pulls and rebuilds. Accounts and pins live in the `state` volume, which is the only thing to back up; the `tiles` volume is a cache of Overture's tiles. Map files too large for Git, the sharp public land and land cover, go in `maps/` beside `deploy/`, which is mounted read-only; without them the smaller copies in `data/` and Overture's own tiles are used. They're read from disk a piece at a time as visitors need them, which is why the container fits in 1 GB of memory. `deploy/install-arch.sh` wraps those steps for a fresh Arch machine, but I haven't used it: Docker was already set up on mine. The image also runs on any host that takes a Dockerfile (port 8080, about 160 MB of memory to start; set `MemoryBudgetMegabytes` to cap what it keeps and `TileCachePath` to keep tiles on disk).

| Folder | What's inside |
|---|---|
| `pipeline/` | Extraction, scoring and map tiles (Python, DuckDB) |
| `src/Foray.Core/` | Route engine, and building networks from Overture's tiles (C#, NetTopologySuite) |
| `src/Foray.Web/` | API, accounts and the map interface (ASP.NET Core, SQLite, TypeScript, MapLibre) |
| `data-check/` | The first look at the data, before anything was built |

</details>

## Data and licenses

See [DATA_LICENSE.md](DATA_LICENSE.md). Map data © OpenStreetMap contributors, Overture Maps Foundation and ESA WorldCover.
