"""Build data/omaha.pmtiles: the whole basemap plus the habitat overlays, from Overture alone."""
import gzip
import json
import math
import os
import time

import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from shapely import wkb

from layers import DETAILED_COVER, ELIGIBLE, NATURAL_WATER, NEVER, con, county, geoms, path, split
from score import WEIGHTS

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "omaha.pmtiles")
BOUNDS = (-96.50, 40.97, -95.82, 41.41)
MIN_ZOOM, MAX_ZOOM = 8, 14
MERC = "ST_Transform(geometry, 'OGC:CRS84', 'EPSG:3857', always_xy := true)"
NAME = "names.primary"


def habitat():
    """Promising ground as polygons: damp woods and wood edges, on eligible land only."""
    m, b = WEIGHTS["mushrooms"], WEIGHTS["berries"]
    area = county()
    land = shapely.union_all(geoms("land_use", ELIGIBLE)).intersection(area)
    land = land.difference(shapely.union_all(geoms("land_use", NEVER)))
    shapely.prepare(land)
    pick = lambda layer, where: [p for g in geoms(layer, where) for p in split(g) if land.intersects(p.buffer(120))]
    wood = shapely.union_all(pick("land_cover", f"subtype='forest' AND {DETAILED_COVER}") + pick("land", "subtype='forest'"))
    damp = shapely.union_all(pick("water", "class IN ('stream','river','oxbow')") + pick("land", "subtype='wetland'"))
    open_land = shapely.union_all(pick("land_cover", f"subtype IN ('shrub','grass') AND {DETAILED_COVER}")
                                  + pick("land", "subtype IN ('shrub','grass')"))
    dry = shapely.union_all(geoms("water", "class IN ('lake','pond','reservoir','river','oxbow')"))
    found = {
        "mushrooms": wood.buffer(m["wood_within"]) & damp.buffer(m["water_within"]),
        "berries": wood.buffer(b["wood_within"]) & open_land.buffer(b["open_within"]),
    }
    for mode, shape in found.items():
        shape = (shape & land).difference(dry).simplify(3)
        for g in shapely.get_parts(shape):
            if g.area > 400:
                yield mode, g


def prepare(c):
    """One table per map layer, in web-mercator meters, with the lowest zoom each feature appears at."""
    def table(name, *selects):
        c.execute(f"CREATE TABLE {name} AS " + " UNION ALL ".join(selects))
        c.execute(f"DELETE FROM {name} WHERE g IS NULL OR ST_IsEmpty(g)")

    table("cover", f"SELECT {MERC} g, subtype AS kind, NULL::VARCHAR AS name, 8 AS z FROM {path('land_cover')} WHERE {DETAILED_COVER} AND subtype <> 'barren'",
          f"SELECT {MERC}, CASE WHEN subtype='forest' THEN 'forest' ELSE 'shrub' END, NULL, 11 FROM {path('land')} WHERE subtype IN ('forest','shrub')",
          f"SELECT {MERC}, 'wetland', NULL, 11 FROM {path('land')} WHERE subtype='wetland'")
    table("landuse", f"""SELECT {MERC} g, CASE WHEN subtype='golf' THEN 'golf' WHEN subtype='protected' THEN 'protected'
            WHEN subtype='education' THEN 'school' WHEN class IN ('cemetery','grave_yard') THEN 'cemetery' ELSE 'park' END AS kind, {NAME} AS name,
            CASE WHEN subtype='protected' THEN 9 ELSE 10 END AS z
            FROM {path('land_use')} WHERE ({ELIGIBLE}) OR class='golf_course' OR class IN ('school','university','college','cemetery')""")
    table("water", f"SELECT {MERC} g, class AS kind, {NAME} AS name, CASE WHEN class IN ('river','lake','reservoir') THEN 8 ELSE 11 END AS z FROM {path('water')} WHERE class NOT IN ('swimming_pool','wastewater','basin')")
    table("buildings", f"SELECT {MERC} g, 'building' AS kind, NULL::VARCHAR AS name, 14 AS z FROM {path('building')}")
    table("roads", f"""SELECT {MERC} g, class AS kind, {NAME} AS name, CASE
            WHEN class IN ('motorway','trunk') THEN 8 WHEN class='primary' THEN 9 WHEN class='secondary' THEN 10 WHEN class='tertiary' THEN 11
            WHEN class IN ('residential','unclassified','living_street') THEN 12 ELSE 14 END AS z
            FROM {path('segment')} WHERE subtype='road' AND class IN ('motorway','trunk','primary','secondary','tertiary','residential','unclassified','living_street','service')
            AND coalesce(subclass,'') NOT IN ('driveway','parking_aisle')""")
    table("paths", f"""SELECT {MERC} g, CASE WHEN coalesce(subclass,'') IN ('sidewalk','crosswalk') THEN 'sidewalk' ELSE class END AS kind, {NAME} AS name,
            CASE WHEN class='cycleway' OR {NAME} ILIKE '%trail%' THEN 10 WHEN coalesce(subclass,'') IN ('sidewalk','crosswalk') THEN 14 ELSE 12 END AS z
            FROM {path('segment')} WHERE subtype='road' AND class IN ('footway','path','cycleway','track','pedestrian','bridleway','steps')""")
    table("rail", f"SELECT {MERC} g, 'rail' AS kind, NULL::VARCHAR AS name, 11 AS z FROM {path('segment')} WHERE subtype='rail'")
    point = lambda where, kind, z, kind_table: f"SELECT ST_PointOnSurface({MERC}) g, {kind} AS kind, {NAME} AS name, {z} AS z FROM {path(kind_table)} WHERE {NAME} IS NOT NULL AND {where}"
    table("labels",
          point("subtype='locality'", "'town'", "CASE WHEN names.primary IN ('Omaha','Bellevue','Papillion','La Vista','Council Bluffs') THEN 8 ELSE 10 END", "division_area"),
          point("subtype IN ('neighborhood','macrohood')", "'neighborhood'", 12, "division_area"),
          point(f"({ELIGIBLE})", "'park'", "CASE WHEN ST_Area(geometry) > 2e-4 THEN 10 WHEN ST_Area(geometry) > 4e-5 THEN 12 ELSE 14 END", "land_use"),
          point("class IN ('lake','reservoir','pond')", "'water'", "CASE WHEN ST_Area(geometry) > 5e-5 THEN 11 ELSE 13 END", "water"))
    c.execute("CREATE TABLE raw_habitat (g BLOB, kind VARCHAR)")
    c.executemany("INSERT INTO raw_habitat VALUES (?, ?)", [(wkb.dumps(g), m) for m, g in habitat()])
    table("habitat", "SELECT ST_Transform(ST_GeomFromWKB(g), 'EPSG:32615', 'EPSG:3857', always_xy := true) g, kind, NULL::VARCHAR AS name, 10 AS z FROM raw_habitat")


LAYERS = ("cover", "landuse", "water", "habitat", "rail", "roads", "paths", "buildings", "labels")


def tile_range(z):
    n = 2 ** z
    col = lambda lon: int((lon + 180) / 360 * n)
    row = lambda lat: int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return range(col(BOUNDS[0]), col(BOUNDS[2]) + 1), range(row(BOUNDS[3]), row(BOUNDS[1]) + 1)


def cut_up(c, name, z, half):
    """Clip a layer's polygons to the tiles of zoom z (plus a margin), so deeper zooms work on small pieces."""
    span = 2 * half / 2 ** z
    columns, lines = tile_range(z)
    wanted, pieces = [], []
    for blob, kind, label, low in c.execute(f"SELECT ST_AsWKB(g), kind, name, z FROM {name}").fetchall():
        wanted.append((wkb.loads(bytes(blob)), kind, label, low))
    tree = shapely.STRtree([w[0] for w in wanted])
    for tx in columns:
        for ty in lines:
            x, y = tx * span - half, half - (ty + 1) * span
            box = (x - span * .03, y - span * .03, x + span * 1.03, y + span * 1.03)
            for i in tree.query(shapely.box(*box)):
                g, kind, label, low = wanted[i]
                g = shapely.make_valid(shapely.clip_by_rect(g, *box))
                if not g.is_empty:
                    pieces.append((wkb.dumps(g), kind, label, low, tx, ty))
    c.execute(f"CREATE TABLE pieces_{name} (g BLOB, kind VARCHAR, name VARCHAR, z INT, px INT, py INT)")
    c.executemany(f"INSERT INTO pieces_{name} VALUES (?, ?, ?, ?, ?, ?)", pieces)
    c.execute(f"CREATE TABLE {name}_cut AS SELECT ST_GeomFromWKB(g) g, kind, name, z, px, py FROM pieces_{name}")


CUT_ZOOM = 12
CUT_LAYERS = ("cover", "landuse", "water", "habitat")


def main():
    began = time.time()
    c = con()
    prepare(c)
    print(f"[{time.time() - began:.0f}s] layers ready", flush=True)
    half = 20037508.342789244
    tiles, size = {}, dict.fromkeys(LAYERS, 0)
    for z in range(MIN_ZOOM, MAX_ZOOM + 1):
        columns, lines = tile_range(z)
        span = 2 * half / 2 ** z
        pixel = span / 4096
        for name in LAYERS:
            pieces = z >= CUT_ZOOM and name in CUT_LAYERS
            if pieces and z == CUT_ZOOM:
                cut_up(c, name, z, half)
            source = f"{name}_cut" if pieces else name
            parent = ", px, py" if pieces else ""
            same = f"AND tx >> {z - CUT_ZOOM} = px AND ty >> {z - CUT_ZOOM} = py" if pieces else ""
            # Points can't be simplified; everything else is thinned to about one screen pixel.
            g = "g" if name in ("labels", "buildings") else f"ST_SimplifyPreserveTopology(g, {pixel * (2 if z == MAX_ZOOM else 6)})"
            c.execute(f"""CREATE OR REPLACE TEMP TABLE cut AS SELECT {g} AS g, kind, name{parent},
                ST_XMin(g) x0, ST_XMax(g) x1, ST_YMin(g) y0, ST_YMax(g) y1 FROM {source}
                WHERE z <= {z} AND (ST_Dimension(g) < 2 OR ST_Area(g) > {(pixel * 16) ** 2})""")
            found = c.execute(f"""
                WITH spread AS (SELECT *, unnest(range(greatest({columns[0]}, floor((x0 + {half}) / {span})::INT), least({columns[-1]}, floor((x1 + {half}) / {span})::INT) + 1)) tx FROM cut),
                     grid AS (SELECT *, unnest(range(greatest({lines[0]}, floor(({half} - y1) / {span})::INT), least({lines[-1]}, floor(({half} - y0) / {span})::INT) + 1)) ty FROM spread),
                     fitted AS (SELECT tx, ty, kind, name, ST_AsMVTGeom(g, ST_Extent(ST_TileEnvelope({z}, tx::INT, ty::INT)), 4096, 64, true) AS geom FROM grid WHERE true {same})
                SELECT tx, ty, ST_AsMVT(struct_pack(geom := geom, kind := kind, name := name), '{name}', 4096, 'geom')
                FROM fitted WHERE geom IS NOT NULL AND NOT ST_IsEmpty(geom) GROUP BY tx, ty""").fetchall()
            for x, y, blob in found:
                tiles[(z, x, y)] = tiles.get((z, x, y), b"") + bytes(blob)
                size[name] += len(blob)
        print(f"[{time.time() - began:.0f}s] zoom {z}: {sum(k[0] == z for k in tiles)} tiles", flush=True)

    with open(OUT, "wb") as f:
        writer = Writer(f)
        for key in sorted(tiles, key=lambda k: zxy_to_tileid(*k)):
            writer.write_tile(zxy_to_tileid(*key), gzip.compress(tiles[key], 9, mtime=0))
        e7 = lambda v: int(v * 1e7)
        writer.finalize(dict(
            tile_type=TileType.MVT, tile_compression=Compression.GZIP, min_zoom=MIN_ZOOM, max_zoom=MAX_ZOOM,
            min_lon_e7=e7(BOUNDS[0]), min_lat_e7=e7(BOUNDS[1]), max_lon_e7=e7(BOUNDS[2]), max_lat_e7=e7(BOUNDS[3]),
            center_zoom=11, center_lon_e7=e7(-96.05), center_lat_e7=e7(41.22)),
            dict(name="Foray Omaha", vector_layers=[dict(id=n, fields=dict(kind="String", name="String")) for n in LAYERS]))
    print(f"omaha.pmtiles: {os.path.getsize(OUT) / 1e6:.1f} MB; uncompressed MB by layer:",
          json.dumps({k: round(v / 1e6, 1) for k, v in size.items()}))


if __name__ == "__main__":
    main()
