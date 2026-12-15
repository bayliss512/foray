"""Build data/omaha.pmtiles: the whole basemap plus the habitat overlays, from Overture alone."""
import gzip
import json
import math
import os
import time

import numpy as np
import shapely
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer
from shapely import wkb

from layers import DETAILED_COVER, ELIGIBLE, NEVER, Index, con, county, geoms, path, rows, split
from places import camps, parking, stops
from score import WEIGHTS

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "omaha.pmtiles")
BOUNDS = (-96.50, 40.97, -95.82, 41.41)
MIN_ZOOM, MAX_ZOOM = 8, 14
MERC = "ST_Transform(geometry, 'OGC:CRS84', 'EPSG:3857', always_xy := true)"
NAME = "names.primary"
TRAIL_NAME = "coalesce(names.primary, '') ILIKE '%trail%'"


def habitat():
    """Promising ground as polygons on eligible land only, in two grades per mode.

    mushrooms: woods near a stream or wetland; mushrooms-fair: other woods.
    berries: wooded edge beside mapped shrubs; berries-fair: wooded edge beside grass.
    """
    m, b = WEIGHTS["mushrooms"], WEIGHTS["berries"]
    area = county()
    land = shapely.union_all(geoms("land_use", ELIGIBLE)).intersection(area)
    land = land.difference(shapely.union_all(geoms("land_use", NEVER)))
    shapely.prepare(land)
    pick = lambda layer, where: [p for g in geoms(layer, where) for p in split(g) if land.intersects(p.buffer(120))]
    wood = shapely.union_all(pick("land_cover", f"subtype='forest' AND {DETAILED_COVER}") + pick("land", "subtype='forest'"))
    damp = shapely.union_all(pick("water", "class IN ('stream','river','oxbow')") + pick("land", "subtype='wetland'"))
    scrub = shapely.union_all(pick("land", "subtype='shrub'"))
    open_land = shapely.union_all(pick("land_cover", f"subtype IN ('shrub','grass') AND {DETAILED_COVER}")
                                  + pick("land", "subtype IN ('shrub','grass')"))
    dry = shapely.union_all(geoms("water", "class IN ('lake','pond','reservoir','river','oxbow')"))
    woods, edge = wood.buffer(m["wood_within"]), wood.buffer(b["wood_within"]) & open_land.buffer(b["open_within"])
    wet, shrubby = damp.buffer(m["water_within"]), scrub.buffer(b["open_within"])
    found = {"mushrooms": woods & wet, "mushrooms-fair": woods - wet, "berries": edge & shrubby, "berries-fair": edge - shrubby}
    for mode, shape in found.items():
        shape = (shape & land).difference(dry).simplify(3)
        for g in shapely.get_parts(shape):
            if g.area > 400:
                yield mode, g


CELL = 450  # meters between markers of one kind
NOTES = {"mushrooms": "Woods near a stream or wetland", "berries": "Woods meet open ground"}


def markers(ground):
    """[(point, kind, name, details, lowest zoom)]: where to look, plus woods, camps, parking and stops."""
    parks = [(g, n) for g, n in rows("land_use", ELIGIBLE, "names.primary") if n]
    park_index = Index([g for g, _ in parks], [n for _, n in parks])
    out = []
    for mode, note in NOTES.items():
        # The biggest patch in each grid square stands for it, with its marker well inside the patch.
        best = {}
        for kind, g in ground:
            if kind.split("-")[0] != mode or (mode == "mushrooms" and kind != mode):
                continue
            for piece in split(g, 60):
                at = piece.representative_point()
                key = (round(at.x / CELL), round(at.y / CELL))
                worth = piece.area * (2 if kind == mode else 1)
                if piece.area > 2500 and worth > best.get(key, (0,))[0]:
                    best[key] = (worth, at)
        for rank, (_, at) in enumerate(sorted(best.values(), key=lambda v: -v[0])):
            i, _d = park_index.nearest([at], 30)
            out.append((at, mode, park_index.labels[i[0]] if i[0] >= 0 else None, dict(note=note), 9 if rank < 12 else 12 if rank < 60 else 13))
    wood = Index(geoms("land_cover", f"subtype='forest' AND {DETAILED_COVER}"))
    named = {}
    for g, n in parks:
        if g.area > named.get(n, (0,))[0]:
            named[n] = (g.area, g)
    for name, (size, g) in named.items():
        spots = shapely.points(np.random.default_rng(1).uniform(g.bounds[:2], g.bounds[2:], (300, 2)))
        spots = spots[shapely.contains(g, spots)]
        share = wood.near(spots, 0).mean() if len(spots) else 0
        if size > 150_000 and share >= 0.35:
            out.append((g.representative_point(), "forest", name, dict(note=f"About {round(share * 20) * 5}% tree cover"), 9 if size > 1e6 else 12))
    out += [(c["at"], "camp", c["name"], c["details"], 9) for c in camps()]
    out += [(p["at"], "parking", p["name"], p["details"], 13 if p["size"] > 800 else 14) for p in parking()]
    out += [(s["at"], s["kind"], s["name"], s["details"], 13 if s["kind"] in ("toilets", "drinking_water") else 14) for s in stops()]
    return out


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
    # Trails people would set out for. City paths are drawn only inside a park: elsewhere most are unlabeled
    # sidewalks and shortcuts, and drawing them clutters streets with lines that don't quite match.
    c.execute(f"CREATE TABLE parkland AS SELECT geometry AS g FROM {path('land_use')} WHERE {ELIGIBLE}")
    c.execute("CREATE INDEX parkland_index ON parkland USING RTREE (g)")
    table("paths", f"""SELECT {MERC} g, class AS kind, {NAME} AS name, CASE WHEN {TRAIL_NAME} THEN 10 ELSE 12 END AS z
            FROM {path('segment')} s WHERE subtype='road' AND class IN ('footway','path','cycleway','track','bridleway','steps')
            AND coalesce(subclass,'') NOT IN ('sidewalk','crosswalk')
            AND ({TRAIL_NAME} OR EXISTS (SELECT 1 FROM parkland p WHERE ST_Intersects(p.g, ST_Centroid(s.geometry))))""")
    table("rail", f"SELECT {MERC} g, 'rail' AS kind, NULL::VARCHAR AS name, 11 AS z FROM {path('segment')} WHERE subtype='rail'")
    point = lambda where, kind, z, kind_table: f"SELECT ST_PointOnSurface({MERC}) g, {kind} AS kind, {NAME} AS name, {z} AS z FROM {path(kind_table)} WHERE {NAME} IS NOT NULL AND {where}"
    # Overture also files townships and voting precincts as localities, so real towns come from usmap.py's list.
    west, south, east, north = BOUNDS
    towns = [(p[0], p[3], p[4], p[5]) for p in json.load(open(os.path.join(os.path.dirname(OUT), "us.json"), encoding="utf8"))["places"]
             if p[2] == "town" and west < p[3] < east and south < p[4] < north]
    c.execute("CREATE TABLE towns (name VARCHAR, lon DOUBLE, lat DOUBLE, people INT)")
    c.executemany("INSERT INTO towns VALUES (?, ?, ?, ?)", towns)
    table("labels",
          "SELECT ST_Transform(ST_Point(lon, lat), 'OGC:CRS84', 'EPSG:3857', always_xy := true) g, 'town' AS kind, name, CASE WHEN people > 10000 THEN 8 ELSE 9 END AS z FROM towns",
          point("subtype IN ('neighborhood','macrohood')", "'neighborhood'", 12, "division_area"),
          point(f"({ELIGIBLE})", "'park'", "CASE WHEN ST_Area(geometry) > 2e-4 THEN 10 WHEN ST_Area(geometry) > 4e-5 THEN 12 ELSE 14 END", "land_use"),
          point("class IN ('lake','reservoir','pond')", "'water'", "CASE WHEN ST_Area(geometry) > 5e-5 THEN 11 ELSE 13 END", "water"))
    # The app covers a rectangle with these layers. Shapes that spill past it would hide the national map's roads.
    west, south, east, north = json.load(open(os.path.join(os.path.dirname(OUT), "meta.json"), encoding="utf8"))["bounds"]
    frame = f"ST_Transform(ST_MakeEnvelope({west}, {south}, {east}, {north}), 'OGC:CRS84', 'EPSG:3857', always_xy := true)"
    for name in ("cover", "landuse", "water"):
        c.execute(f"UPDATE {name} SET g = ST_Intersection(ST_MakeValid(g), {frame}) WHERE NOT ST_Within(g, {frame})")
        c.execute(f"DELETE FROM {name} WHERE ST_IsEmpty(g)")
    c.execute("CREATE TABLE raw_habitat (g BLOB, kind VARCHAR)")
    ground = list(habitat())
    c.executemany("INSERT INTO raw_habitat VALUES (?, ?)", [(wkb.dumps(g), m) for m, g in ground])
    c.execute("CREATE TABLE raw_points (g BLOB, kind VARCHAR, name VARCHAR, details VARCHAR, z INT)")
    c.executemany("INSERT INTO raw_points VALUES (?, ?, ?, ?, ?)", [(wkb.dumps(g), k, n, json.dumps(d, ensure_ascii=False), z) for g, k, n, d, z in markers(ground)])
    table("points", "SELECT ST_Transform(ST_GeomFromWKB(g), 'EPSG:32615', 'EPSG:3857', always_xy := true) g, kind, name, z, details FROM raw_points")
    table("habitat", "SELECT ST_Transform(ST_GeomFromWKB(g), 'EPSG:32615', 'EPSG:3857', always_xy := true) g, kind, NULL::VARCHAR AS name, 9 AS z FROM raw_habitat")


LAYERS = ("cover", "landuse", "water", "habitat", "rail", "roads", "paths", "buildings", "labels", "points")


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
            extra = ", details" if name == "points" else ""
            same = f"AND tx >> {z - CUT_ZOOM} = px AND ty >> {z - CUT_ZOOM} = py" if pieces else ""
            # Points can't be simplified; everything else is thinned to about one screen pixel.
            g = "g" if name in ("labels", "buildings", "points") else f"ST_SimplifyPreserveTopology(g, {pixel * (2 if z == MAX_ZOOM else 6)})"
            c.execute(f"""CREATE OR REPLACE TEMP TABLE cut AS SELECT {g} AS g, kind, name{extra}{parent},
                ST_XMin(g) x0, ST_XMax(g) x1, ST_YMin(g) y0, ST_YMax(g) y1 FROM {source}
                WHERE z <= {z} AND (ST_Dimension(g) < 2 OR ST_Area(g) > {(pixel * 16) ** 2})""")
            found = c.execute(f"""
                WITH spread AS (SELECT *, unnest(range(greatest({columns[0]}, floor((x0 + {half}) / {span})::INT), least({columns[-1]}, floor((x1 + {half}) / {span})::INT) + 1)) tx FROM cut),
                     grid AS (SELECT *, unnest(range(greatest({lines[0]}, floor(({half} - y1) / {span})::INT), least({lines[-1]}, floor(({half} - y0) / {span})::INT) + 1)) ty FROM spread),
                     fitted AS (SELECT tx, ty, kind, name{extra}, ST_AsMVTGeom(g, ST_Extent(ST_TileEnvelope({z}, tx::INT, ty::INT)), 4096, 64, true) AS geom FROM grid WHERE true {same})
                SELECT tx, ty, ST_AsMVT(struct_pack(geom := geom, kind := kind, name := name{", details := details" if extra else ""}), '{name}', 4096, 'geom')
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
