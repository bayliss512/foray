"""Build maps/us-cover.pmtiles: the country's land cover at full detail, so fields and woods are as sharp everywhere as in Omaha.

Overture's ready-made tiles squeeze a whole zoom-13 tile of land cover into a few dozen points, so fields come out
as soft blobs. Omaha's own map is built from the source data instead; this does the same for the whole country.
It's several GB, so it lives in maps/ outside Git, and the map uses Overture's tiles wherever it's missing.

    python uscover.py            # downloads once (11 GB kept in cache/), then builds in pieces on most cores; safe to stop and rerun
    python uscover.py --only X,Y # just the zoom-7 piece X,Y, to try changes quickly

Three steps, each kept so a rerun picks up where it stopped:
  1. fetch: the detailed copy of Overture's land cover, in map meters, filed by zoom-7 tile (about 300 km across)
  2. pieces: each zoom-7 tile's own tiles at zooms 10 to 13, worked out on its own core
  3. merge: every piece into one file
"""
import glob
import gzip
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed

import duckdb
import mapbox_vector_tile as mvt
import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, tileid_to_zxy, zxy_to_tileid
from pmtiles.writer import Writer

from download import RELEASE
from layers import DETAILED_COVER
from usdetail import AREAS, CACHE, DATA, WORLD

OUT = os.path.join(DATA, "..", "maps", "us-cover.pmtiles")
SOURCE = os.path.join(CACHE, "us-cover")  # parquet files, one folder per zoom-7 tile
PIECES = os.path.join(CACHE, "us-cover-pieces")
CHUNK = 7  # each core works on one tile of this zoom at a time
# Zoom 9 is left to Overture's tiles: fields are too small to see that far out, and full detail made each tile 140 KB.
ZOOMS = range(10, 14)
EXTENT, LAST_EXTENT = 4096, 8192  # the last zoom is enlarged past Overture's own zoom 13, so it keeps finer units
ROUGH = 2  # map meters: the source is drawn from 10 m satellite pixels, so nothing finer is lost
# The same kinds the map colors. Barren land is left as plain background, as in Omaha.
KINDS = ("forest", "shrub", "grass", "crop", "urban", "wetland", "mangrove", "moss", "snow", "glacier")
HALF = WORLD / 2
SIZE = WORLD / 2 ** CHUNK
BIG = -1  # filed here: shapes too large to belong to one zoom-7 tile, read by every piece


def fetch():
    """Step 1: one pass over Overture's files per region, written out filed by zoom-7 tile."""
    if os.path.exists(os.path.join(SOURCE, "done")):
        return
    c = duckdb.connect()
    c.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2'; SET threads=24; SET memory_limit='24GB'; SET http_retries=8")
    c.execute(f"SET temp_directory='{os.path.join(CACHE, 'duckdb-temp')}'")
    kinds = ", ".join(f"'{k}'" for k in KINDS)
    for i, (west, south, east, north) in enumerate(AREAS):
        began = time.time()
        c.execute(f"""COPY (
            WITH shapes AS (
                SELECT subtype AS kind, ST_Simplify(ST_Transform(geometry, 'OGC:CRS84', 'EPSG:3857', always_xy := true), {ROUGH}) AS g
                FROM read_parquet('s3://overturemaps-us-west-2/release/{RELEASE}/theme=base/type=land_cover/*')
                WHERE bbox.xmin > {west} AND bbox.xmin < {east} AND bbox.ymin > {south} AND bbox.ymin < {north}
                  AND {DETAILED_COVER} AND subtype IN ({kinds})),
            boxed AS (SELECT kind, g, ST_XMin(g) x0, ST_YMin(g) y0, ST_XMax(g) x1, ST_YMax(g) y1 FROM shapes WHERE NOT ST_IsEmpty(g))
            SELECT kind, ST_AsWKB(g) AS g, x0, y0, x1, y1,
                CASE WHEN x1 - x0 > {SIZE / 2} OR y1 - y0 > {SIZE / 2} THEN {BIG} ELSE floor(((x0 + x1) / 2 + {HALF}) / {SIZE})::INT END AS cx,
                CASE WHEN x1 - x0 > {SIZE / 2} OR y1 - y0 > {SIZE / 2} THEN {BIG} ELSE floor(({HALF} - (y0 + y1) / 2) / {SIZE})::INT END AS cy
            FROM boxed
        ) TO '{SOURCE}' (FORMAT parquet, PARTITION_BY (cx, cy), FILENAME_PATTERN 'area{i}_{{i}}', OVERWRITE_OR_IGNORE)""")
        print(f"area {i + 1} of {len(AREAS)} fetched in {time.time() - began:.0f}s", flush=True)
    open(os.path.join(SOURCE, "done"), "w").close()


def chunks():
    """The zoom-7 tiles that have any land cover filed under them."""
    found = set()
    for folder in glob.glob(os.path.join(SOURCE, "cx=*", "cy=*")):
        cx, cy = int(folder.split("cx=")[1].split(os.sep)[0]), int(folder.split("cy=")[1])
        if cx != BIG:
            found.add((cx, cy))
    return sorted(found)


def load(cx, cy):
    """The land cover that reaches into one zoom-7 tile: its own, its neighbors' that spill over, and the big shapes."""
    left, top = cx * SIZE - HALF, HALF - cy * SIZE
    margin = SIZE / 64
    files = [f for dx in (-1, 0, 1) for dy in (-1, 0, 1) for f in glob.glob(os.path.join(SOURCE, f"cx={cx + dx}", f"cy={cy + dy}", "*.parquet"))]
    files += glob.glob(os.path.join(SOURCE, f"cx={BIG}", f"cy={BIG}", "*.parquet"))
    if not files:
        return np.array([]), np.array([])
    listed = ", ".join(f"'{f}'" for f in files)
    rows = duckdb.execute(f"""SELECT kind, g FROM read_parquet([{listed}])
        WHERE x1 >= {left - margin} AND x0 <= {left + SIZE + margin} AND y1 >= {top - SIZE - margin} AND y0 <= {top + margin}""").fetchall()
    return shapely.make_valid(shapely.from_wkb([g for _, g in rows])), np.array([k for k, _ in rows])


def piece(cx, cy):
    """Step 2: every tile at zooms 10 to 13 inside one zoom-7 tile, saved as its own file."""
    out = os.path.join(PIECES, f"{cx}_{cy}")
    if os.path.exists(out + ".idx.npy"):
        return cx, cy, 0, 0.0
    began = time.time()
    raw, kind = load(cx, cy)
    tiles = []
    if len(raw):
        area = shapely.area(raw)
        for z in ZOOMS:
            extent = LAST_EXTENT if z == ZOOMS[-1] else EXTENT
            size = WORLD / 2 ** z
            unit = size / extent
            # Half a unit of this zoom's tiles, and nothing smaller than about two units square.
            keep = area > (2 * unit) ** 2
            if not keep.any():
                continue
            shapes = shapely.simplify(raw[keep], max(float(ROUGH), unit / 2))
            k = kind[keep]
            tree = shapely.STRtree(shapes)
            n = 2 ** (z - CHUNK)
            edge = size / 64
            for ty in range(cy * n, (cy + 1) * n):
                top = HALF - ty * size
                for tx in range(cx * n, (cx + 1) * n):
                    left = tx * size - HALF
                    box = (left - edge, top - size - edge, left + size + edge, top + edge)
                    near = tree.query(shapely.box(*box), predicate="intersects")
                    if not len(near):
                        continue
                    near.sort()
                    parts, source = shapely.get_parts(shapely.clip_by_rect(shapes[near], *box), return_index=True)
                    good = ~shapely.is_empty(parts) & (shapely.get_dimensions(parts) == 2)
                    if not good.any():
                        continue
                    local = shapely.transform(parts[good], lambda p: (p - (left, top)) / (unit, -unit))
                    # One feature per kind keeps tiles small; the map only needs to know what each patch is.
                    which = k[near[source[good]]]
                    features = []
                    for name in np.unique(which):
                        merged = shapely.multipolygons(shapely.get_parts(local[which == name]))
                        features.append(dict(geometry=merged, properties=dict(kind=str(name))))
                    data = mvt.encode([dict(name="cover", features=features)], default_options={"y_coord_down": True, "extents": extent})
                    tiles.append((zxy_to_tileid(z, tx, ty), gzip.compress(data, 6, mtime=0)))
    tiles.sort()
    with open(out + ".bin.part", "wb") as f:
        index = []
        for tile, data in tiles:
            index.append((tile, f.tell(), len(data)))
            f.write(data)
    os.replace(out + ".bin.part", out + ".bin")
    np.save(out + ".idx.npy", np.array(index, dtype=np.int64).reshape(-1, 3))
    return cx, cy, len(tiles), time.time() - began


def merge():
    """Step 3: every piece into one file, in the tile order PMTiles wants."""
    index = []
    for name in glob.glob(os.path.join(PIECES, "*.idx.npy")):
        rows = np.load(name)
        stem = name[:-len(".idx.npy")]
        # Only this version's zooms: pieces built before a change may hold others.
        index += [(int(t), stem, int(o), int(n)) for t, o, n in rows if tileid_to_zxy(int(t))[0] in ZOOMS]
    index.sort()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT + ".part", "wb") as f:
        writer, files = Writer(f), {}
        for tile, stem, offset, length in index:
            if stem not in files:
                files[stem] = open(stem + ".bin", "rb")
            src = files[stem]
            src.seek(offset)
            writer.write_tile(tile, src.read(length))
        for src in files.values():
            src.close()
        e7 = lambda v: int(v * 1e7)
        writer.finalize(dict(
            tile_type=TileType.MVT, tile_compression=Compression.GZIP, min_zoom=ZOOMS[0], max_zoom=ZOOMS[-1],
            min_lon_e7=e7(-180), min_lat_e7=e7(18), max_lon_e7=e7(-66), max_lat_e7=e7(72), center_zoom=10, center_lon_e7=e7(-96), center_lat_e7=e7(39)),
            dict(name="Foray US land cover", attribution="Overture Maps Foundation, ESA WorldCover",
                 vector_layers=[dict(id="cover", fields={"kind": "String"})]))
    os.replace(OUT + ".part", OUT)
    return len(index)


def main():
    began = time.time()
    say = lambda *a: print(f"[{time.time() - began:.0f}s]", *a, flush=True)
    fetch()
    say("land cover fetched")
    os.makedirs(PIECES, exist_ok=True)
    only = next((a for a in sys.argv[1:] if "," in a), None) if "--only" in sys.argv else None
    todo = [tuple(map(int, only.split(",")))] if only else chunks()
    say(f"{len(todo)} pieces to build")
    workers = max(1, min(len(todo), (os.cpu_count() or 4) - 6))
    done, tiles = 0, 0
    with ProcessPoolExecutor(workers) as pool:
        for future in as_completed([pool.submit(piece, cx, cy) for cx, cy in todo]):
            cx, cy, n, took = future.result()
            done, tiles = done + 1, tiles + n
            if took:
                say(f"piece {cx},{cy}: {n} tiles in {took:.0f}s ({done} of {len(todo)})")
    if only:
        return
    count = merge()
    say(f"us-cover.pmtiles: {count} tiles, {os.path.getsize(OUT) / 1e9:.2f} GB")


if __name__ == "__main__":
    main()
