"""Build us-lands.pmtiles: the country's public land at every zoom from 8 up, so park edges stay sharp.

us-detail.pmtiles keeps one rough copy of public land at zoom 8. This file keeps each zoom's own copy instead,
simplified only as much as that zoom can show, and the map enlarges the last zoom until Overture's own tiles take
over at zoom 13. Two versions:

    python uslands.py           # zooms 8-12 from land fetched at 2 m: about 160 MB, kept in maps/ outside Git
    python uslands.py --small   # zooms 8-11 from usdetail.py's land at 12 m: under GitHub's 100 MB, in data/

The server serves maps/ first and falls back to data/, so the small one is there for development and CI.
"""
import gzip
import os
import sys
import time

import mapbox_vector_tile as mvt
import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

from usdetail import DATA, LANDS, WORLD, fetch

SMALL = "--small" in sys.argv
OUT = os.path.join(DATA if SMALL else os.path.join(DATA, "..", "maps"), "us-lands.pmtiles")
# How finely the land is fetched, in map meters, and the zooms kept.
ROUGH = 12 if SMALL else 2
ZOOMS = range(8, 12 if SMALL else 13)
EXTENT = 4096
# The last zoom is enlarged to zoom 13, so it keeps finer units.
LAST_EXTENT = 8192
# Square map meters; at zoom 10 and closer, small neighborhood parks are worth showing too.
SMALLEST = {8: 50_000, 9: 30_000, 10: 10_000, 11: 3_000, 12: 1_500}


def tiles_of(shapes, z, extent):
    """(tile, pieces in tile units, index of each piece's shape), a row of tiles at a time."""
    size = WORLD / 2 ** z
    unit, edge, half = size / extent, size / 64, WORLD / 2
    tree = shapely.STRtree(shapes)
    west, south, east, north = shapely.total_bounds(shapes)
    xs = np.arange(int((west + half) / size), int((east + half) / size) + 1)
    for y in range(int((half - north) / size), int((half - south) / size) + 1):
        top = half - y * size
        lefts = xs * size - half
        boxes = shapely.box(lefts - edge, top - size - edge, lefts + size + edge, top + edge)
        which, near = tree.query(boxes, predicate="intersects")
        if not len(which):
            continue
        order = np.argsort(which, kind="stable")
        which, near = which[order], near[order]
        for i in np.unique(which):
            mine = np.sort(near[which == i])
            left = lefts[i]
            box = (left - edge, top - size - edge, left + size + edge, top + edge)
            parts, source = shapely.get_parts(shapely.clip_by_rect(shapes[mine], *box), return_index=True)
            keep = ~shapely.is_empty(parts) & (shapely.get_dimensions(parts) == 2)
            if keep.any():
                local = shapely.transform(parts[keep], lambda p: (p - (left, top)) / (unit, -unit))
                yield (z, int(xs[i]), y), local, mine[source[keep]]


def main():
    began = time.time()
    say = lambda *a: print(f"[{time.time() - began:.0f}s]", *a, flush=True)
    land = fetch("lands" if SMALL else "lands-fine", *LANDS, rough=ROUGH)
    raw = shapely.make_valid(shapely.from_wkb([g for *_, g in land]))
    kind = np.array([k for k, *_ in land])
    name = [n for _, n, _ in land]
    area = shapely.area(raw)
    say(f"{len(land)} pieces of land")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    # Written beside the old file and swapped in at the end, so a running server never serves half a file.
    with open(OUT + ".part", "wb") as f:
        writer, sizes = Writer(f), {}
        for z in ZOOMS:
            extent = LAST_EXTENT if z == ZOOMS[-1] else EXTENT
            # Half a unit of this zoom's tiles, but never finer than the land was fetched at.
            rough = max(float(ROUGH), WORLD / 2 ** z / extent / 2)
            big = np.flatnonzero(area > SMALLEST[z])
            shapes = shapely.make_valid(shapely.simplify(raw[big], rough))
            k = kind[big]
            # 'Never' land only matters where it overlaps a park, as in usdetail.py.
            touches = np.zeros(len(shapes), bool)
            touches[np.unique(shapely.STRtree(shapes[k == "open"]).query(shapes, predicate="intersects")[0])] = True
            use = np.flatnonzero((k == "open") | touches)
            shapes, k, ids = shapes[use], k[use], big[use]
            say(f"zoom {z}: {len(use)} shapes, simplified to {rough:.0f} m")
            encoded = []
            for key, parts, source in tiles_of(shapes, z, extent):
                features = [dict(geometry=g, properties=dict(kind=str(k[i]), **({"name": name[ids[i]]} if k[i] == "open" and name[ids[i]] else {})))
                            for g, i in zip(parts, source)]
                data = gzip.compress(mvt.encode([dict(name="lands", features=features)],
                                                 default_options={"y_coord_down": True, "extents": extent}), 9, mtime=0)
                encoded.append((zxy_to_tileid(*key), data))
            encoded.sort()
            for tile, data in encoded:
                writer.write_tile(tile, data)
            sizes[z] = (len(encoded), sum(len(d) for _, d in encoded))
            say(f"zoom {z}: {sizes[z][0]} tiles, {sizes[z][1] / 1e6:.1f} MB")
        e7 = lambda v: int(v * 1e7)
        writer.finalize(dict(
            tile_type=TileType.MVT, tile_compression=Compression.GZIP, min_zoom=ZOOMS[0], max_zoom=ZOOMS[-1],
            min_lon_e7=e7(-180), min_lat_e7=e7(18), max_lon_e7=e7(-66), max_lat_e7=e7(72), center_zoom=8, center_lon_e7=e7(-96), center_lat_e7=e7(39)),
            dict(name="Foray US public land", attribution="© OpenStreetMap contributors, Overture Maps Foundation",
                 vector_layers=[dict(id="lands", fields={"kind": "String", "name": "String"})]))
    os.replace(OUT + ".part", OUT)
    say(f"us-lands.pmtiles: {os.path.getsize(OUT) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
