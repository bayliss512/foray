"""Build the national side of Foray from Overture: data/us.pmtiles and data/us.json.

us.pmtiles is the zoomed-out map of the United States (zooms 2 to 7). Overture publishes ready-made tiles, but
the zoomed-out ones run to 13 MB each and every release is deleted after about two months. So this keeps only
what shows at that scale. From zoom 9 the app streams Overture's own tiles.

us.json holds state outlines, for the regional guide, and the towns and public lands people can search for.
"""
import gzip
import json
import math
import os
import time
from concurrent.futures import ProcessPoolExecutor

import duckdb
import mapbox_vector_tile as mvt
import shapely
from pmtiles.reader import Reader
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from shapely import wkb
from shapely.geometry import mapping, shape
from urllib.request import Request, urlopen

from download import RELEASE

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
TILES = f"https://tiles.overturemaps.org/{RELEASE}"
S3 = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme="
AREAS = [(-125.5, 24.0, -66.0, 49.9), (-179.9, 51.0, -129.0, 71.9), (-161.0, 18.5, -154.5, 22.5), (-67.5, 17.6, -65.0, 18.7)]
MIN_ZOOM, MAX_ZOOM = 2, 7
PIXEL = 8  # tile units per screen pixel
WILD = ("national_park", "state_park", "forest", "wilderness_area", "nature_reserve", "protected_landscape_seascape",
        "species_management_area", "natural_monument")
WATER = ("ocean", "lake", "river", "reservoir", "water", "canal")


def open_tiles(theme):
    def read(offset, length):
        for attempt in range(5):
            try:
                request = Request(f"{TILES}/{theme}.pmtiles", headers={"Range": f"bytes={offset}-{offset + length - 1}", "User-Agent": "foray-pipeline"})
                return urlopen(request, timeout=90).read()
            except OSError:
                if attempt == 4:
                    raise
                time.sleep(2 ** attempt)
    return Reader(read)


def keep(theme, layer, p, kind_of, z):
    """The kind a feature is drawn as, and the layer it goes in; None to leave it out."""
    if layer == "land_cover":
        return ("cover", p.get("subtype"))
    if layer == "land_use" and p.get("class") in WILD:
        return ("landuse", "protected")
    if layer == "water" and p.get("subtype") in WATER and (kind_of != "LineString" or (p.get("class") == "river" and z >= 6)):
        return ("water", p["subtype"])
    if layer == "division_boundary" and p.get("subtype") in ("country", "region") and p.get("class") == "land":
        return ("borders", p["subtype"])
    return None


def overview_tile(key):
    z, x, y = key
    layers = {}
    for theme in ("base", "divisions"):
        data = open_tiles(theme).get(z, x, y)
        if not data:
            continue
        for name, layer in mvt.decode(gzip.decompress(data), default_options={"y_coord_down": True}).items():
            for f in layer["features"]:
                found = keep(theme, name, f["properties"], f["geometry"]["type"].replace("Multi", ""), z)
                if not found:
                    continue
                g = shapely.make_valid(shape(f["geometry"]))
                flat = f["geometry"]["type"].endswith("Polygon")
                if flat and g.area < (PIXEL * (3 if found[0] == "cover" else 2)) ** 2:
                    continue
                g = g.simplify(PIXEL * 0.6)
                if not g.is_empty and g.geom_type != "GeometryCollection":
                    layers.setdefault(found[0], {}).setdefault(found[1], []).append(g)
    if not layers:
        return key, None
    out = [dict(name=name, features=[dict(geometry=part, properties=dict(kind=kind))
                                     for kind, shapes in kinds.items() for part in merged(name, shapes)])
           for name, kinds in layers.items()]
    return key, gzip.compress(mvt.encode(out, default_options={"y_coord_down": True, "extents": 4096}), 9, mtime=0)


def merged(name, shapes):
    """Lines of one kind join up; they compress far better as one feature."""
    if name == "borders":
        lines = shapely.line_merge(shapely.union_all(shapes)).simplify(PIXEL * 0.6)
        return [g for g in shapely.get_parts(lines) if g.length > PIXEL * 2]
    return shapes


def tile_keys():
    keys = set()
    for z in range(MIN_ZOOM, MAX_ZOOM + 1):
        n = 2 ** z
        column = lambda lon: int((lon + 180) / 360 * n)
        row = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
        for west, south, east, north in AREAS:
            for x in range(max(0, column(west) - 1), min(n - 1, column(east) + 1) + 1):
                for y in range(max(0, row(north) - 1), min(n - 1, row(south) + 1) + 1):
                    keys.add((z, x, y))
    return sorted(keys, key=lambda k: zxy_to_tileid(*k))


def national_lists(c):
    states = c.execute(f"""SELECT region, names.primary, ST_AsWKB(geometry) FROM read_parquet('{S3}divisions/type=division_area/*')
        WHERE country = 'US' AND subtype = 'region' AND class = 'land' ORDER BY region""").fetchall()
    shapes = shapely.coverage_simplify([shapely.make_valid(wkb.loads(bytes(s[2]))) for s in states], 0.03)
    outlines = []
    for (code, name, _), g in zip(states, shapes):
        parts = [p for p in shapely.get_parts(g) if p.geom_type == "Polygon" and (p.area > 0.004 or g.area < 0.1)]
        outlines.append(dict(type="Feature", properties=dict(code=code[3:], name=name),
                             geometry=json.loads(shapely.to_geojson(shapely.set_precision(shapely.MultiPolygon(parts), 0.001)))))
    towns = c.execute(f"""SELECT names.primary, region[4:], ST_X(geometry), ST_Y(geometry), coalesce(population, 0)
        FROM read_parquet('{S3}divisions/type=division/*') WHERE country = 'US' AND subtype = 'locality'
        AND names.primary IS NOT NULL AND region IS NOT NULL AND (class IN ('city', 'town') OR population >= 200)
        ORDER BY 5 DESC, id""").fetchall()
    kinds = ", ".join(f"'{k}'" for k in WILD)
    lands = c.execute(f"""SELECT names.primary, class, ST_X(ST_PointOnSurface(geometry)), ST_Y(ST_PointOnSurface(geometry)), ST_Area(geometry) a
        FROM read_parquet('{S3}base/type=land_use/*') WHERE subtype = 'protected' AND class IN ({kinds}) AND names.primary IS NOT NULL
        AND bbox.xmin BETWEEN -180 AND -65 AND bbox.ymin BETWEEN 17 AND 72 AND (ST_Area(geometry) > 2e-4 OR class IN ('national_park', 'state_park'))
        ORDER BY a DESC, id""").fetchall()
    tree, codes = shapely.STRtree(shapes), [s[0][3:] for s in states]
    found, seen = [], set()
    for name, klass, lon, lat, size in lands:
        hit = tree.query(shapely.Point(lon, lat), predicate="intersects")
        if len(hit) and (name, codes[hit[0]]) not in seen:
            seen.add((name, codes[hit[0]]))
            found.append([name, codes[hit[0]], "park", round(lon, 4), round(lat, 4), round(size * 1e4)])
    cities, used = [], set()
    for name, state, lon, lat, people in towns:
        if (name, state) not in used:
            used.add((name, state))
            cities.append([name, state, "town", round(lon, 4), round(lat, 4), people])
    return dict(states=dict(type="FeatureCollection", features=outlines), places=cities + found)


def main():
    began = time.time()
    say = lambda *a: print(f"[{time.time() - began:4.0f}s]", *a, flush=True)
    c = duckdb.connect()
    c.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';")
    national = national_lists(c)
    with open(os.path.join(OUT, "us.json"), "w", encoding="utf8") as f:
        json.dump(national, f, ensure_ascii=False, separators=(",", ":"))
    say(f"us.json: {len(national['states']['features'])} states, {len(national['places']):,} places,",
        f"{os.path.getsize(os.path.join(OUT, 'us.json')) / 1e6:.1f} MB")

    keys, made = tile_keys(), {}
    with ProcessPoolExecutor(min(12, os.cpu_count())) as pool:
        for i, (key, tile) in enumerate(pool.map(overview_tile, keys)):
            if tile:
                made[key] = tile
            if i % 100 == 99:
                say(f"{i + 1} of {len(keys)} tiles")
    out = os.path.join(OUT, "us.pmtiles")
    with open(out, "wb") as f:
        writer = Writer(f)
        for key in keys:
            if key in made:
                writer.write_tile(zxy_to_tileid(*key), made[key])
        e7 = lambda v: int(v * 1e7)
        writer.finalize(dict(tile_type=TileType.MVT, tile_compression=Compression.GZIP, min_zoom=MIN_ZOOM, max_zoom=MAX_ZOOM,
                             min_lon_e7=e7(-180), min_lat_e7=e7(15), max_lon_e7=e7(-60), max_lat_e7=e7(73),
                             center_zoom=4, center_lon_e7=e7(-98), center_lat_e7=e7(39)),
                        dict(name="Foray United States", release=RELEASE))
    say(f"us.pmtiles: {os.path.getsize(out) / 1e6:.1f} MB, {len(made)} tiles; largest {max(map(len, made.values())) / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
