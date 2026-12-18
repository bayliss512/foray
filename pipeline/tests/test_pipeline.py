import json
import os
import re
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from access import denied_ranges, is_closed  # noqa: E402
from score import WEIGHTS, combine  # noqa: E402


def rule(kind, between=None, **when):
    return {"access_type": kind, "when": when or None, "between": between}


@pytest.mark.parametrize("rules, closed", [
    (None, False),
    ([rule("allowed")], False),
    ([rule("denied")], True),
    ([rule("denied", mode=["motor_vehicle"])], False),
    ([rule("denied", mode=["bicycle"])], False),
    ([rule("denied", mode=["foot"])], True),
    ([rule("allowed", recognized=["as_private"])], True),
    ([rule("allowed", mode=["foot"]), rule("allowed", recognized=["as_private"])], False),
    ([rule("denied"), rule("designated", mode=["foot", "bicycle"])], False),
    ([rule("denied", heading="backward")], False),
])
def test_who_may_walk(rules, closed):
    assert is_closed(0, 1, denied_ranges(rules)) is closed


def test_partial_closure_only_affects_that_stretch():
    ranges = denied_ranges([rule("denied", between=[0.5, 0.8])])
    assert not is_closed(0.0, 0.5, ranges)
    assert is_closed(0.4, 0.6, ranges)
    assert not is_closed(0.8, 1.0, ranges)


def facts(**on):
    names = ("eligible", "wood_close", "wood_near", "open_near", "scrub", "stream", "water", "park", "off_street", "sight")
    return {n: np.array([on.get(n, False)]) for n in names}


def test_no_foraging_points_on_ineligible_land():
    everything = facts(**{n: True for n in facts()})
    everything["eligible"] = np.array([False])
    mushrooms, berries, scenic = combine(WEIGHTS, **everything)
    assert mushrooms[0] == 0 and berries[0] == 0 and scenic[0] > 0


def test_woods_near_water_beat_dry_woods():
    wet = combine(WEIGHTS, **facts(eligible=True, wood_close=True, stream=True))[0][0]
    dry = combine(WEIGHTS, **facts(eligible=True, wood_close=True))[0][0]
    assert wet > dry > 0


def test_berries_need_both_sides_of_an_edge():
    assert combine(WEIGHTS, **facts(eligible=True, wood_near=True))[1][0] == 0
    assert combine(WEIGHTS, **facts(eligible=True, open_near=True))[1][0] == 0
    assert combine(WEIGHTS, **facts(eligible=True, wood_near=True, open_near=True))[1][0] > 0


def test_land_cover_uses_only_the_detailed_band():
    from layers import DETAILED_COVER
    assert "min_zoom = 8" in DETAILED_COVER


def test_splitting_a_polygon_changes_no_answers():
    import shapely
    from layers import Index, split
    blob = shapely.union_all([shapely.Point(x, (x * 7) % 90).buffer(30, 64) for x in range(0, 400, 25)])
    assert len(split(blob)) > 1
    rng = np.random.default_rng(0)
    points = shapely.points(rng.uniform(-100, 500, 500), rng.uniform(-100, 200, 500))
    assert (Index([blob]).near(points, 20) == shapely.dwithin(points, blob, 20)).all()


DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data")


def load(name):
    return json.load(open(os.path.join(DATA, name), encoding="utf8"))


def test_every_state_belongs_to_one_guide_region():
    states = [s for r in load("guide.json")["regions"] for s in r["states"]]
    assert len(states) == len(set(states)) == 51
    assert set(states) == {f["properties"]["code"] for f in load("us.json")["states"]["features"]}


def test_every_guide_entry_has_a_credited_photo_and_warns_about_lookalikes():
    for s in load("guide.json")["species"]:
        for size in ("", "-small"):
            assert os.path.getsize(os.path.join(DATA, "photos", f"{s['id']}{size}.webp")) > 1000, s["name"]
        assert s["photo"]["by"] and s["photo"]["source"].startswith(("https://www.inaturalist.org/observations/", "https://commons.wikimedia.org/wiki/File:"))
        assert s["confused"] and s["habitat"] and s["look"], s["name"]
        assert s["use"] in ("eaten", "caution", "inedible", "poisonous", "deadly"), s["name"]
        assert s["regions"] and all(r["months"] and set(r["months"]) <= set(range(1, 13)) for r in s["regions"].values()), s["name"]


def test_every_mushroom_says_how_it_is_cooked_and_lookalikes_stay_lookalikes():
    for s in load("guide.json")["species"]:
        assert s["cooking"] or s["group"] != "mushrooms", s["name"]
        # Cooking and eating advice belongs in its own line, not in what a species is confused with.
        assert not re.search(r"\b(raw|cook\w*|cyanide|can kill|vomiting)\b", s["confused"], re.I), s["name"]


def test_private_parking_is_left_out():
    for lot in load("places.json")["parking"]:
        assert "private" not in (lot["details"] or {}).get("access", "").lower()
