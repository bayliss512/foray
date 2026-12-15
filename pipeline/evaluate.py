"""Do the scores match what someone who knows Omaha would expect?

    python evaluate.py                        # the named areas
    python evaluate.py 41.2345,-96.1234 ...   # your own spots, compared with random parkland

Spots given on the command line are only printed, never saved. Scores cover a 75 m circle.
"""
import sys

import numpy as np
import shapely
from pyproj import Transformer

from layers import ELIGIBLE, UTM, county, geoms
from score import Scorer

TO_UTM = Transformer.from_crs("EPSG:4326", UTM, always_xy=True)


def random_points(area, n, seed=1):
    rng = np.random.default_rng(seed)
    shapely.prepare(area)
    x0, y0, x1, y1 = area.bounds
    found = np.array([], dtype=object)
    while len(found) < n:
        batch = shapely.points(rng.uniform(x0, x1, n * 4), rng.uniform(y0, y1, n * 4))
        found = np.concatenate([found, batch[shapely.contains(area, batch)]])
    return found[:n]


def named(name):
    return shapely.union_all(geoms("land_use", f"names.primary = '{name}'"))


def main(spots):
    scorer, area = Scorer(), county()
    score = lambda pts: [v.mean() for v in scorer.score(pts, np.zeros(len(pts), bool))[0]]
    downtown = shapely.box(*TO_UTM.transform(-95.945, 41.253), *TO_UTM.transform(-95.925, 41.265))
    places = {
        "Fontenelle Forest": named("Fontenelle Forest"),
        "Zorinsky Lake": named("Zorinsky Lake Park"),
        "Chalco Hills": named("Chalco Hills Recreation Area"),
        "Keystone Trail, 50 m": shapely.union_all(geoms("segment", "names.primary = 'Keystone Trail'")).buffer(50),
        "Downtown": downtown,
        "Farmland": shapely.union_all(geoms("land_use", "class = 'farmland'")).intersection(area),
        "Residential, not park": shapely.union_all(geoms("land_use", "class = 'residential'")).intersection(area)
            .difference(shapely.union_all(geoms("land_use", ELIGIBLE))),
    }
    print(f"{'':24}mushrooms  berries  scenic")
    result = {}
    for name, shape in places.items():
        result[name] = score(random_points(shape, 3000))
        print(f"{name:24}{result[name][0]:9.2f}{result[name][1]:9.2f}{result[name][2]:8.2f}")

    if spots:
        parkland = random_points(shapely.union_all(geoms("land_use", ELIGIBLE)).intersection(area), 400)
        base = np.array([score(random_points(p.buffer(75), 60)) for p in parkland])
        print("\nYour spots, with the share of random parkland each one beats:")
        for text in spots:
            lat, lon = map(float, text.split(","))
            mine = score(random_points(shapely.Point(TO_UTM.transform(lon, lat)).buffer(75), 300))
            print(f"{text:24}" + "  ".join(f"{m} {v:.2f} (beats {np.mean(base[:, i] < v):.0%})"
                                           for i, (m, v) in enumerate(zip(("mushrooms", "berries", "scenic"), mine))))
        return

    m, b = ({k: v[i] for k, v in result.items()} for i in (0, 1))
    checks = {
        "Fontenelle leads for mushrooms": max(m, key=m.get) == "Fontenelle Forest",
        "Chalco and Zorinsky lead for berries": set(sorted(b, key=b.get)[-2:]) == {"Chalco Hills", "Zorinsky Lake"},
        "Downtown, farmland and private residential never score": all(
            max(m[k], b[k]) < 0.005 for k in ("Downtown", "Farmland", "Residential, not park")),
    }
    print()
    for text, ok in checks.items():
        print("PASS" if ok else "FAIL", text)
    sys.exit(not all(checks.values()))


if __name__ == "__main__":
    main(sys.argv[1:])
