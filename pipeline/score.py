"""Habitat and scenery scores for points on the ground."""
import json
import os

import numpy as np

from layers import DETAILED_COVER, ELIGIBLE, NATURAL_WATER, NEVER, Index, geoms, rows

WEIGHTS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "weights.json")))

# Place categories worth a look on a walk. Galleries, stadiums and the like are destinations, not sights.
SIGHT_PLACES = ("monument", "sculpture_statue", "sculpture_park", "botanical_garden", "street_art", "waterfall",
                "history_museum", "art_museum", "museum", "observatory", "nature_reserve", "wildlife_sanctuary",
                "science_museum", "childrens_museum", "zoo")
MIN_CONFIDENCE = 0.75


def combine(weights, *, eligible, wood_close, wood_near, open_near, scrub, stream, water, park, off_street, sight):
    """Turn yes/no facts about each point into three scores. Pure, so it can be tested directly."""
    m, b, s = weights["mushrooms"], weights["berries"], weights["scenic"]
    mushrooms = np.where(wood_close, np.where(stream, m["wood_near_water"], m["dry_wood"]), 0.0) * eligible
    berries = np.where(wood_near & open_near, b["edge"] + b["mapped_scrub_bonus"] * scrub, 0.0) * eligible
    scenic = (s["water"] * water + s["park"] * park + s["trees"] * wood_close
              + s["off_street"] * off_street + s["sight"] * sight)
    return np.clip(mushrooms, 0, 1), np.clip(berries, 0, 1), np.clip(scenic, 0, 1)


class Scorer:
    def __init__(self):
        wood = geoms("land_cover", f"subtype='forest' AND {DETAILED_COVER}") + geoms("land", "subtype='forest'")
        scrub = geoms("land", "subtype='shrub'")
        open_land = (geoms("land_cover", f"subtype IN ('shrub','grass') AND {DETAILED_COVER}") + scrub
                     + geoms("land", "subtype='grass'"))
        damp = rows("water", "class IN ('stream','river','oxbow')", "names.primary, class")
        damp += rows("land", "subtype='wetland'", "names.primary, 'wetland'")
        water = rows("water", NATURAL_WATER, "names.primary, class")
        parks = rows("land_use", ELIGIBLE, "names.primary, class")
        self.wood, self.scrub, self.open = Index(wood), Index(scrub), Index(open_land)
        self.damp = Index([r[0] for r in damp], [(r[1], r[2]) for r in damp])
        self.water = Index([r[0] for r in water], [(r[1], r[2]) for r in water])
        self.parks = Index([r[0] for r in parks], [r[1] for r in parks])
        self.never = Index(geoms("land_use", NEVER))
        self.sights = Index([g for g, *_ in sights()])

    def score(self, points, off_street):
        m, b, s = WEIGHTS["mushrooms"], WEIGHTS["berries"], WEIGHTS["scenic"]
        park = self.parks.near(points, 0)
        facts = dict(
            eligible=park & ~self.never.near(points, 0),
            wood_close=self.wood.near(points, m["wood_within"]),
            wood_near=self.wood.near(points, b["wood_within"]),
            open_near=self.open.near(points, b["open_within"]),
            scrub=self.scrub.near(points, b["open_within"]),
            stream=self.damp.near(points, m["water_within"]),
            water=self.water.near(points, s["water_within"]),
            park=park,
            off_street=off_street,
            sight=self.sights.near(points, s["sight_within"]),
        )
        return combine(WEIGHTS, **facts), facts


def sights():
    """[(point, name, kind)] for things worth passing: named places, viewpoints and public art."""
    kinds = ", ".join(f"'{k}'" for k in SIGHT_PLACES)
    found = rows("place", f"""taxonomy.primary IN ({kinds}) AND confidence >= {MIN_CONFIDENCE}
        AND names.primary IS NOT NULL AND coalesce(operating_status, 'open') = 'open'""", "names.primary, taxonomy.primary")
    found += rows("infrastructure", "class IN ('viewpoint','artwork') OR (subtype='tower' AND class='observation')",
                  "names.primary, class")
    return [(g.centroid, name, kind) for g, name, kind in found]
