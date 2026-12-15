"""Turn the cached Overture slice into Foray's routing graph and place lists.

    python download.py   # once
    python build.py      # data/graph.bin, data/places.json, data/meta.json
    python tiles.py      # data/omaha.pmtiles
"""
import json
import os
import re
import struct
import time
from collections import Counter

import numpy as np
import shapely
from pyproj import Transformer
from shapely.ops import substring

from access import denied_ranges, is_closed
from download import RELEASE
from layers import ELIGIBLE, UTM, Index, county, geoms, rows
from score import MIN_CONFIDENCE, WEIGHTS, Scorer, sights

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
TO_LONLAT = Transformer.from_crs(UTM, "EPSG:4326", always_xy=True)

PATHS = {"footway", "path", "cycleway", "track", "steps", "pedestrian", "bridleway"}
STREETS = {"residential", "living_street", "service", "unclassified"}
CURBSIDE = STREETS - {"service"} | {"tertiary", "secondary", "primary", "trunk"}
SKIP_SUBCLASS = {"driveway", "parking_aisle", "drive_through"}
TRAIL, SIDEWALK, STREET, BARE_STREET = range(4)  # edge kinds, shared with Foray.Core
ALONGSIDE = 20          # a sidewalk this close to a street belongs to it
MIN_NETWORK = 5_000     # drop isolated networks with less than this many meters of path
NOTHING = 0xFFFF
VERSION = 1


def load_edges(area):
    """Split every walkable segment at its connectors."""
    cls = ", ".join(f"'{c}'" for c in sorted(PATHS | STREETS))
    raw = rows("segment", f"subtype='road' AND class IN ({cls})",
               "class, subclass, connectors, to_json(access_restrictions)::VARCHAR, names.primary")
    edges, dropped = [], Counter()
    for geom, klass, subclass, connectors, rules, name in raw:
        if subclass in SKIP_SUBCLASS:
            dropped["driveways and parking aisles"] += geom.length
            continue
        if not area.intersects(geom):
            continue
        closed = denied_ranges(json.loads(rules) if rules else None)
        stops = sorted({(c["at"], c["connector_id"]) for c in connectors})
        for (a, start), (b, end) in zip(stops, stops[1:]):
            if b - a < 1e-9:
                continue
            length = geom.length * (b - a)
            if is_closed(a, b, closed):
                dropped["private or closed to walkers"] += length
                continue
            line = geom if (a, b) == (0, 1) else substring(geom, a, b, normalized=True)
            if line.geom_type != "LineString" or line.length < 0.05 or not area.covers(line):
                continue
            edges.append(dict(a=start, b=end, line=line, klass=klass, subclass=subclass, name=name))
    return edges, dropped


def main_networks(edges, dropped):
    """Keep networks big enough to walk in, so nobody starts on a stranded scrap of path."""
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for e in edges:
        parent[find(e["a"])] = find(e["b"])
    size = Counter()
    for e in edges:
        size[find(e["a"])] += e["line"].length
    kept = [e for e in edges if size[find(e["a"])] >= MIN_NETWORK]
    dropped["isolated scraps"] += sum(v for v in size.values() if v < MIN_NETWORK)
    return kept, sum(v >= MIN_NETWORK for v in size.values())


def sample(edges):
    """Points every ~25 m along each edge, plus which edge each belongs to."""
    step = WEIGHTS["sample_every"]
    lines = np.array([e["line"] for e in edges], dtype=object)
    length = shapely.length(lines)
    count = np.maximum(1, np.ceil(length / step).astype(int))
    owner = np.repeat(np.arange(len(edges)), count)
    first = np.repeat(np.cumsum(count) - count, count)
    position = (np.arange(len(owner)) - first + 0.5) / count[owner]
    return shapely.line_interpolate_point(lines[owner], position, normalized=True), owner, count, length


def classify(edges, points, owner, count):
    """Trail, sidewalk, street with a sidewalk beside it, or street without one mapped."""
    share = lambda hit: np.bincount(owner, hit, len(edges)) / count
    curb = ", ".join(f"'{c}'" for c in sorted(CURBSIDE))
    by_street = share(Index(geoms_raw("segment", f"class IN ({curb})")).near(points, ALONGSIDE)) >= 0.6
    by_walk = share(Index(geoms_raw("segment", "class IN ('footway','cycleway','path')")).near(points, ALONGSIDE)) >= 0.6
    kind = np.empty(len(edges), np.uint8)
    for i, e in enumerate(edges):
        if e["klass"] in PATHS:
            # Most city sidewalks are mapped as plain footways, so judge them by the street beside them.
            curbside = e["subclass"] in ("sidewalk", "crosswalk") or (e["klass"] in ("footway", "steps") and by_street[i])
            kind[i] = SIDEWALK if curbside else TRAIL
        else:
            kind[i] = STREET if by_walk[i] else BARE_STREET
    return kind


def geoms_raw(kind, where):
    return [r[0] for r in rows(kind, where)]


def lonlat(x, y):
    lon, lat = TO_LONLAT.transform(x, y)
    return np.round(np.asarray(lon) * 1e7).astype("<i4"), np.round(np.asarray(lat) * 1e7).astype("<i4")


def place_lists(area, node_xy, node_tree, edges, scores, length, owner_park, park_names):
    """Everything the app can search for or point out, each with a walkable starting point."""
    def start_near(point, reach):
        i, d = node_tree.nearest([point], reach)
        return None if i[0] < 0 else node_xy[i[0]]

    def entry(name, kind, point, **extra):
        lon, lat = TO_LONLAT.transform(point[0], point[1])
        return dict(name=name, kind=kind, lon=round(lon, 6), lat=round(lat, 6), **extra)

    search, seen = [], set()

    def add(name, kind, at, **extra):
        key = (name.lower(), round(at[0] / 1500), round(at[1] / 1500))
        if key not in seen:
            seen.add(key)
            search.append(entry(name, kind, at, **extra))

    sites = rows("place", f"len(websites) > 0 AND confidence >= {MIN_CONFIDENCE} AND names.primary IS NOT NULL",
                 "names.primary, websites[1]")
    site_index = Index([r[0] for r in sites])
    parks = [(shapely.make_valid(g), n) for g, n in rows("land_use", ELIGIBLE, "names.primary") if n and area.intersects(g)]
    websites = {}
    norm = lambda s: re.sub(r"[^a-z ]", "", s.lower()).strip()
    for shape, name in sorted(parks, key=lambda p: -p[0].area):
        for i in site_index.tree.query(shape.buffer(150), predicate="intersects"):
            if norm(sites[i][1]) == norm(name) and sites[i][2].startswith("http"):
                websites.setdefault(name, sites[i][2])
        inside = node_tree.tree.query(shape.buffer(60), predicate="intersects")
        if len(inside):
            at = node_xy[inside[np.argmin(np.hypot(*(node_xy[inside] - np.array(shape.centroid.coords[0])).T))]]
            add(name, "park", at)

    trails = {}
    for e in edges:
        if e["name"] and e["klass"] in PATHS and "trail" in e["name"].lower():
            trails.setdefault(e["name"], []).append(e["line"])
    for name, lines in sorted(trails.items()):
        if sum(x.length for x in lines) > 800:
            whole = shapely.union_all(lines)
            at = start_near(shapely.Point(shapely.ops.nearest_points(whole, whole.centroid)[0]), 100)
            if at is not None:
                add(name, "trail", at)

    for shape, name, subtype in rows("division_area", "subtype IN ('neighborhood','macrohood','locality')", "names.primary, subtype"):
        if name and area.intersects(shape.representative_point()):
            at = start_near(shape.centroid, 1500)
            if at is not None:
                add(name, "town" if subtype == "locality" else "neighborhood", at)

    sight_list = []
    for point, name, kind in sights():
        if area.contains(point):
            sight_list.append(entry(name, kind, (point.x, point.y)))
            at = start_near(point, 300) if name else None
            if at is not None:
                add(name, "sight", at)

    stops = []
    for point, kind in rows("infrastructure", "class IN ('toilets','drinking_water')", "class"):
        if area.contains(point.centroid):
            stops.append(entry(None, kind, (point.centroid.x, point.centroid.y)))
    for point, name in rows("place", f"""taxonomy.primary = 'coffee_shop' AND confidence >= 0.9
            AND coalesce(operating_status,'open') = 'open' AND names.primary IS NOT NULL""", "names.primary"):
        if area.contains(point):
            stops.append(entry(name, "coffee", (point.x, point.y)))

    # The best places to begin each kind of outing, offered when a start has nothing nearby.
    starts, by_name = {}, {s["name"]: s for s in search if s["kind"] == "park"}
    for mode, values in scores.items():
        worth = Counter()
        for park, value in zip(owner_park, values * length):
            if park != NOTHING:
                worth[park_names[park]] += value
        starts[mode] = [dict(by_name[n], value=round(v)) for n, v in worth.most_common(30) if n in by_name][:12]
    return dict(search=search, sights=sight_list, stops=stops, websites=websites, starts=starts)


def main():
    began = time.time()
    say = lambda *a: print(f"[{time.time() - began:4.0f}s]", *a, flush=True)
    area = county()
    edges, dropped = load_edges(area)
    say(f"{len(edges):,} walkable edges")
    edges, networks = main_networks(edges, dropped)
    say(f"{len(edges):,} edges kept in {networks} networks; dropped km:",
        {k: round(v / 1000) for k, v in dropped.items()})

    points, owner, count, length = sample(edges)
    kind = classify(edges, points, owner, count)
    say("edge kinds (trail, sidewalk, street with sidewalk, street without), km:",
        [round(length[kind == k].sum() / 1000) for k in range(4)])

    scorer = Scorer()
    (mush, berry, scenic), facts = scorer.score(points, kind[owner] == TRAIL)
    mean = lambda v: np.bincount(owner, v, len(edges)) / count
    scores = dict(mushrooms=mean(mush), berries=mean(berry), scenic=mean(scenic))
    say("scored")

    # What each edge is in or near, for the explanations.
    names = sorted({e["name"] for e in edges if e["name"]} | {n for n in scorer.parks.labels if n}
                   | {n for n, _ in scorer.water.labels + scorer.damp.labels if n})
    number = {n: i for i, n in enumerate(names)}
    assert len(names) < NOTHING
    middle = shapely.line_interpolate_point(np.array([e["line"] for e in edges], dtype=object), 0.5, normalized=True)
    park_i, _ = scorer.parks.nearest(middle, 5)
    park = np.array([number.get(scorer.parks.labels[i], NOTHING) if i >= 0 else NOTHING for i in park_i])
    water_i, water_d = scorer.water.nearest(middle, 250)
    water = np.array([number.get(scorer.water.labels[i][0], NOTHING) if i >= 0 else NOTHING for i in water_i])
    kinds = ["", "stream", "river", "lake", "pond", "reservoir", "oxbow", "lagoon"]
    water_kind = np.array([kinds.index(scorer.water.labels[i][1]) if i >= 0 else 0 for i in water_i])
    street = np.array([number.get(e["name"], NOTHING) for e in edges])
    flags = ((mean(facts["wood_close"]) >= 0.5) * 1 + (mean(facts["wood_near"] & facts["open_near"]) >= 0.5) * 2
             + (mean(facts["stream"]) >= 0.5) * 4 + (mean(facts["eligible"]) >= 0.5) * 8)

    ids, xy = {}, []
    for e in edges:
        for key, at in (("a", 0), ("b", -1)):
            if e[key] not in ids:
                ids[e[key]] = len(xy)
                xy.append(e["line"].coords[at])
    xy = np.array(xy)

    simple = shapely.simplify(np.array([e["line"] for e in edges], dtype=object), 1.0)
    coords, line_of = shapely.get_coordinates(simple, return_index=True)
    offsets = np.concatenate([[0], np.cumsum(np.bincount(line_of, minlength=len(edges)))])

    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "graph.bin"), "wb") as f:
        text = json.dumps(names, ensure_ascii=False).encode()
        f.write(b"FORY" + struct.pack("<iiiii", VERSION, len(xy), len(edges), len(coords), len(text)))
        byte = lambda v: np.round(np.clip(v, 0, 1) * 255).astype("u1")
        for column in (*lonlat(*xy.T),
                       np.array([ids[e["a"]] for e in edges], "<i4"), np.array([ids[e["b"]] for e in edges], "<i4"),
                       length.astype("<f4"), offsets.astype("<i4"), *lonlat(*coords.T),
                       street.astype("<u2"), park.astype("<u2"), water.astype("<u2"),
                       np.minimum(water_d, 255).astype("u1"), water_kind.astype("u1"), kind, flags.astype("u1"),
                       byte(scores["mushrooms"]), byte(scores["berries"]), byte(scores["scenic"])):
            f.write(column.tobytes())
        f.write(text)
    say(f"graph.bin: {len(xy):,} nodes, {os.path.getsize(os.path.join(OUT, 'graph.bin')) / 1e6:.1f} MB")

    places = place_lists(area, xy, Index(shapely.points(xy)), edges, scores, length, park, names)
    json.dump(places, open(os.path.join(OUT, "places.json"), "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
    lon0, lat0, lon1, lat1 = TO_LONLAT.transform_bounds(*area.bounds)
    json.dump(dict(
        release=RELEASE, area="Douglas and Sarpy counties, Nebraska",
        bounds=[round(v, 5) for v in (lon0, lat0, lon1, lat1)], nodes=len(xy), edges=len(edges),
        kilometers=round(length.sum() / 1000), trailKilometers=round(length[kind == TRAIL].sum() / 1000),
        sights=len(places["sights"]), droppedKilometers={k: round(v / 1000) for k, v in dropped.items()},
    ), open(os.path.join(OUT, "meta.json"), "w"), indent=2)
    say("places:", {k: len(v) for k, v in places.items()})
    for mode, best in places["starts"].items():
        say(f"best for {mode}:", ", ".join(s["name"] for s in best[:8]))


if __name__ == "__main__":
    main()
