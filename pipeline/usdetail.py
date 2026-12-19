"""Build data/us-detail.pmtiles: the country's main roads and public land, from Overture's source files.

Overture's ready-made tiles merge or drop most roads between zooms 5 and 13, and drop what kind of land each park
is below zoom 13. Without this, highways come out in pieces and most parks count for nothing outside Omaha.
It reads about 10 GB over the network, and keeps only the result.
"""
import gzip
import json
import os
import time

import duckdb
import mapbox_vector_tile as mvt
import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

from download import RELEASE
from layers import ELIGIBLE, NEVER

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE, DATA = os.path.join(HERE, "cache"), os.path.join(HERE, "..", "data")
OUT = os.path.join(DATA, "us-detail.pmtiles")
AREAS = ((-125.0, 24.4, -66.5, 49.5), (-170.0, 51.0, -129.9, 71.6), (-160.4, 18.8, -154.7, 22.3))
# The lowest zoom each kind appears at. The map enlarges the last zoom until Overture's own tiles are complete.
ROADS = {"motorway": 3, "trunk": 5, "primary": 7, "secondary": 8}
MAX_ZOOM = 8
EXTENT = 16384  # finer than usual, because of that enlarging
WORLD = 40_075_016.686
SMALLEST = 50_000  # square map meters of public land; roughly 7 acres on the ground
# Public land, and the land inside it that's never open for foraging.
LANDS = ("theme=base/type=land_use", f"CASE WHEN {NEVER} THEN 'never' ELSE 'open' END AS kind, names.primary AS name",
         f"(({ELIGIBLE}) OR (({NEVER}) AND class NOT IN ('farmland', 'farmyard'))) AND ST_Dimension(geometry) = 2")
WOODS = ("national_park", "state_park", "forest", "wilderness_area", "nature_reserve")


def fetch(name, kind, columns, where, rough=12):
    """One query against Overture's source files, simplified to `rough` map meters, kept so that a rerun doesn't repeat it."""
    out = os.path.join(CACHE, f"us-{name}.parquet")
    if not os.path.exists(out):
        os.makedirs(CACHE, exist_ok=True)
        c = duckdb.connect()
        c.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET threads=16; SET memory_limit='8GB'; SET http_retries=8")
        # One simple range per query: DuckDB skips other countries' data for these, but reads the whole world for an OR.
        for i, (west, south, east, north) in enumerate(AREAS):
            c.execute(f"""CREATE {'TABLE t AS' if i == 0 else 'TEMP TABLE more AS'} SELECT {columns}, ST_AsWKB(ST_Simplify(ST_Transform(geometry, 'OGC:CRS84', 'EPSG:3857', always_xy := true), {rough})) AS g
                FROM read_parquet('s3://overturemaps-us-west-2/release/{RELEASE}/{kind}/*')
                WHERE bbox.xmin > {west} AND bbox.xmin < {east} AND bbox.ymin > {south} AND bbox.ymin < {north} AND ({where})""")
            if i:
                c.execute("INSERT INTO t FROM more; DROP TABLE more")
        c.execute(f"COPY t TO '{out}.part' (FORMAT parquet)")
        os.replace(out + ".part", out)
    return duckdb.execute(f"SELECT * FROM '{out}'").fetchall()


def slice_up(shapes, z):
    """(tile, pieces, which shape each came from) for every tile a set of shapes touches, in that tile's own units."""
    size = WORLD / 2 ** z
    unit, edge, half = size / EXTENT, size / 64, WORLD / 2
    tree = shapely.STRtree(shapes)
    west, south, east, north = shapely.total_bounds(shapes)
    for x in range(int((west + half) / size), int((east + half) / size) + 1):
        for y in range(int((half - north) / size), int((half - south) / size) + 1):
            left, top = x * size - half, half - y * size
            box = (left - edge, top - size - edge, left + size + edge, top + edge)
            near = np.sort(tree.query(shapely.box(*box)))
            if not len(near):
                continue
            parts, source = shapely.get_parts(shapely.clip_by_rect(shapes[near], *box), return_index=True)
            keep = ~shapely.is_empty(parts) & (shapely.get_dimensions(parts) == shapely.get_dimensions(shapes[0]))
            if keep.any():
                local = shapely.transform(parts[keep], lambda p: (p - (left, top)) / (unit, -unit))
                yield (z, x, y), local, near[source[keep]]


def main():
    began = time.time()
    say = lambda *a: print(f"[{time.time() - began:.0f}s]", *a, flush=True)
    tiles = {}  # {tile: {layer: features}}
    add = lambda key, layer, g, **p: tiles.setdefault(key, {}).setdefault(layer, []).append(dict(geometry=g, properties=p))

    kinds = ", ".join(f"'{k}'" for k in ROADS)
    roads = {}
    for kind, g in fetch("roads", "theme=transportation/type=segment", "class", f"class IN ({kinds}) AND subtype = 'road' AND coalesce(subclass, '') <> 'link'"):
        roads.setdefault(kind, []).append(g)
    for kind, first in reversed(ROADS.items()):  # main roads last, so they're drawn on top
        whole = shapely.get_parts(shapely.line_merge(shapely.multilinestrings(shapely.get_parts(shapely.from_wkb(roads[kind])))))
        say(f"{kind}: {len(whole)} lines")
        for z in range(first, MAX_ZOOM + 1):
            # Half a screen pixel at its own zoom; the last zoom keeps enough shape to be enlarged.
            rough = WORLD / 2 ** z / 1024 if z < MAX_ZOOM else 30
            lines = shapely.simplify(whole, rough)
            for key, parts, _ in slice_up(lines[shapely.length(lines) > (rough * 4 if z < MAX_ZOOM else 60)], z):
                add(key, "roads", shapely.multilinestrings(parts), kind=kind)

    # The same rules as Omaha's own data: 'open' land can count for foraging, 'never' land can't, even inside a park.
    land = fetch("lands", *LANDS)
    shapes = shapely.from_wkb([g for *_, g in land])
    big = np.flatnonzero(shapely.area(shapes) > SMALLEST)
    land, shapes = [land[i] for i in big], shapely.simplify(shapely.make_valid(shapes[big]), 25)
    say(f"land: {len(land)} pieces big enough")
    kind = np.array([k for k, *_ in land])
    open_land = shapely.STRtree(shapes[kind == "open"])
    # 'Never' land only matters where it overlaps a park.
    touches = np.zeros(len(shapes), bool)
    touches[np.unique(open_land.query(shapes, predicate="intersects")[0])] = True
    use = np.flatnonzero((kind == "open") | touches)
    say(f"land: {(kind[use] == 'open').sum()} open, {(kind[use] == 'never').sum()} never, of {len(land)}")
    for key, parts, source in slice_up(shapes[use], MAX_ZOOM):
        for g, i in zip(parts, source):
            add(key, "lands", g, kind=str(kind[use[i]]), **({"name": land[use[i]][1]} if kind[use[i]] == "open" and land[use[i]][1] else {}))

    # One labeled point for each large wood, from the list that search uses.
    names = [p for p in json.load(open(os.path.join(DATA, "us.json"), encoding="utf8"))["places"] if p[2] == "park"]
    lon, lat = np.array([p[3] for p in names]), np.radians([p[4] for p in names])
    at = shapely.points(lon / 360 * WORLD, np.log(np.tan(np.pi / 4 + lat / 2)) * WORLD / (2 * np.pi))
    for key, parts, source in slice_up(at, MAX_ZOOM):
        size = WORLD / 2 ** MAX_ZOOM
        for g, i in zip(parts, source):
            if 0 <= g.x < EXTENT and 0 <= g.y < EXTENT:
                add(key, "woods", g, name=names[i][0], size=names[i][5])

    with open(OUT, "wb") as f:
        writer, packed = Writer(f), []
        for key in sorted(tiles, key=lambda k: zxy_to_tileid(*k)):
            layers = [dict(name=name, features=features) for name, features in tiles[key].items()]
            data = gzip.compress(mvt.encode(layers, default_options={"y_coord_down": True, "extents": EXTENT}), 9, mtime=0)
            writer.write_tile(zxy_to_tileid(*key), data)
            packed.append((len(data), key))
        e7 = lambda v: int(v * 1e7)
        writer.finalize(dict(
            tile_type=TileType.MVT, tile_compression=Compression.GZIP, min_zoom=min(ROADS.values()), max_zoom=MAX_ZOOM,
            min_lon_e7=e7(-180), min_lat_e7=e7(18), max_lon_e7=e7(-66), max_lat_e7=e7(72), center_zoom=4, center_lon_e7=e7(-96), center_lat_e7=e7(39)),
            dict(name="Foray US detail", attribution="© OpenStreetMap contributors, Overture Maps Foundation",
                 vector_layers=[dict(id=layer, fields={}) for layer in ("roads", "lands", "woods")]))
    say(f"us-detail.pmtiles: {os.path.getsize(OUT) / 1e6:.1f} MB, {len(tiles)} tiles, largest {max(packed)[0] / 1000:.0f} KB at {max(packed)[1]}")
    for z in range(3, MAX_ZOOM + 1):
        say(f"  zoom {z}: {sum(n for n, k in packed if k[0] == z) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
