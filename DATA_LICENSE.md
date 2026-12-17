# Data sources and licenses

The map files in `data/` are derived from [Overture Maps](https://overturemaps.org/) release 2026-11-18.0.

| Layer | Source | License |
|---|---|---|
| Paths, roads, water, land, land use, infrastructure, buildings | © OpenStreetMap contributors and others, via Overture Maps Foundation | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Land cover | © ESA WorldCover project, contains modified Copernicus Sentinel data, via Overture Maps Foundation | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Places | Overture Maps Foundation contributors | [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/), with some Apache 2.0 and CC0 records |

`data/guide.json` was written for Foray. Its regions, months and sighting counts are tallies of research-grade observations from [iNaturalist](https://www.inaturalist.org/), read through its public API in December 2026. No observation records are included.

`data/photos/` holds one photo for each entry in the guide. Apart from the pecan truffle, their photographers released them on iNaturalist under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), a public domain dedication, checked in December 2026. The [pecan truffle photo](https://commons.wikimedia.org/wiki/File:Pecan_truffle.png) is listed as public domain on Wikimedia Commons, credited to the US Department of Agriculture and University of Florida extension. The Oregon truffle's species is its photographer's own identification, which the guide says. Credit isn't required, but `data/photos/credits.json` names each photographer and links the original. They're resized, some are cropped, and their embedded camera data is removed.

Because the routing graph and tiles are derived from OpenStreetMap, `data/` is made available under the ODbL 1.0, apart from the photos.

Map label glyphs are Noto Sans, under the SIL Open Font License 1.1.
