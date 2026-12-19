"""Load Overture layers from the cache as projected shapely geometries, and answer distance questions."""
import os

import duckdb
import numpy as np
import shapely
from shapely import STRtree, wkb

CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache").replace("\\", "/")
UTM = "EPSG:32615"
COUNTIES = ("Douglas County", "Sarpy County")

# Overture ships land cover once per zoom band. Only this band has full detail; mixing them in
# makes downtown Omaha look like forest.
DETAILED_COVER = "cartography.min_zoom = 8"

# Land where foraging points may count. A protected area must have a name, so that someone can look
# up who manages it and what the rules are. Marine sanctuaries and reserves are open water, so they're left out.
ELIGIBLE = """(subtype = 'park' AND class = 'park') OR class = 'recreation_ground'
    OR (subtype = 'protected' AND class <> 'aboriginal_land' AND names.primary IS NOT NULL AND names.primary NOT ILIKE '%marine%')"""
# Land where they never count, even if a park polygon overlaps it.
NEVER = """class IN ('farmland', 'farmyard', 'orchard', 'vineyard', 'cemetery', 'grave_yard', 'industrial',
    'commercial', 'retail', 'construction', 'aboriginal_land', 'landfill', 'quarry', 'religious')
    OR subtype IN ('golf', 'military', 'education', 'medical')"""

NATURAL_WATER = "class IN ('stream', 'river', 'lake', 'pond', 'reservoir', 'oxbow', 'lagoon')"

_con = None


def con():
    global _con
    if _con is None:
        _con = duckdb.connect()
        _con.execute("INSTALL spatial; LOAD spatial;")
    return _con


def path(kind):
    return f"'{CACHE}/{kind}.parquet'"


def rows(kind, where="true", cols="id"):
    """Return [(geometry in meters, *cols)]."""
    sql = f"""SELECT ST_AsWKB(ST_Transform(geometry, 'OGC:CRS84', '{UTM}', always_xy := true)), {cols}
              FROM {path(kind)} WHERE {where} ORDER BY id"""
    return [(wkb.loads(bytes(r[0])), *r[1:]) for r in con().execute(sql).fetchall()]


def geoms(kind, where="true"):
    out = [shapely.make_valid(r[0]) for r in rows(kind, where)]
    return [g for g in out if not g.is_empty]


def county():
    names = ", ".join(f"'{n}'" for n in COUNTIES)
    area = shapely.union_all(geoms("division_area", f"subtype='county' AND region='US-NE' AND names.primary IN ({names})"))
    shapely.prepare(area)
    return area


def split(geom, corners=120):
    """Cut a large polygon into box-shaped pieces with few corners each. Lines and points pass through."""
    if geom.is_empty:
        return []
    if geom.geom_type not in ("Polygon", "MultiPolygon", "GeometryCollection") or shapely.get_num_coordinates(geom) <= corners:
        return [geom]
    x0, y0, x1, y1 = geom.bounds
    if max(x1 - x0, y1 - y0) < 10:
        return [geom]
    if x1 - x0 > y1 - y0:
        mid = (x0 + x1) / 2
        halves = ((x0, y0, mid, y1), (mid, y0, x1, y1))
    else:
        mid = (y0 + y1) / 2
        halves = ((x0, y0, x1, mid), (x0, mid, x1, y1))
    return [p for box in halves for p in split(shapely.make_valid(shapely.clip_by_rect(geom, *box)), corners)]


class Index:
    """A spatial index that answers 'is each point within d meters of anything here?'"""

    def __init__(self, geometries, labels=None):
        # Distance to a polygon with 100,000 corners is slow. Cutting it into small pieces gives the
        # same answer hundreds of times faster.
        pieces = [(piece, i) for i, g in enumerate(geometries) for piece in split(g)]
        self.geometries = np.array([p for p, _ in pieces], dtype=object)
        self.labels = [labels[i] for _, i in pieces] if labels else None
        self.tree = STRtree(self.geometries)

    def near(self, points, distance):
        hit = np.zeros(len(points), bool)
        if len(self.geometries):
            hit[self.tree.query(points, predicate="dwithin", distance=distance)[0]] = True
        return hit

    def nearest(self, points, distance):
        """For each point: index of the nearest geometry (-1 if none in range) and its distance."""
        which = np.full(len(points), -1)
        dist = np.full(len(points), np.inf)
        if len(self.geometries):
            (p, g), d = self.tree.query_nearest(points, max_distance=distance, return_distance=True, all_matches=False)
            which[p], dist[p] = g, d
        return which, dist
