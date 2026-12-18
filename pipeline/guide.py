"""Build data/guide.json: which species in species.py are found in each US region, and when.

Regions and seasons come from research-grade sightings on iNaturalist, so nothing about range rests on
anyone's memory. Photos come from photos.py, which runs first. Takes about 15 minutes, because it keeps to iNaturalist's limit of one request a second.
"""
import json
import os
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from species import BERRIES, COOKING, GREENS, MUSHROOMS, NUTS

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "data", "guide.json")
PHOTOS = os.path.join(HERE, "..", "data", "photos", "credits.json")
CACHE = os.path.join(HERE, "cache", "sightings.json")
API = "https://api.inaturalist.org/v1"

REGIONS = {
    "northeast": ("Northeast", "ME NH VT MA RI CT NY NJ PA DE MD DC"),
    "southeast": ("Southeast", "VA WV KY TN NC SC GA FL AL MS AR LA"),
    "midwest": ("Midwest", "OH MI IN IL WI MN IA MO"),
    "plains": ("Northern Plains", "ND SD NE KS"),
    "texoma": ("Texas and Oklahoma", "TX OK"),  # kept apart from Nebraska, where spring comes a month later
    "rockies": ("Rockies and Great Basin", "MT ID WY CO UT NV"),
    "southwest": ("Southwest", "AZ NM"),
    "northwest": ("Pacific Northwest", "WA OR"),
    "california": ("California", "CA"),
    "alaska": ("Alaska", "AK"),
    "hawaii": ("Hawaiʻi", "HI"),
}
FEWEST = 15        # sightings needed before a species is listed for a region
FEWEST_FRUIT = 5   # fewer people mark fruit on their plant sightings
FEWEST_TRUFFLE = 5  # they grow underground, so few are ever photographed
IN_SEASON = 0.35   # a month counts as in season at this share of the busiest month
FRUITING = dict(term_id=12, term_value_id=14)  # iNaturalist's "flowers and fruits: fruits or seeds"

# The guide's tab, its entries, and whether only sightings marked as fruiting count.
GROUPS = (("mushrooms", MUSHROOMS, False), ("berries", BERRIES, True), ("plants", NUTS, True), ("plants", GREENS, False))


def ask(cache, route, **query):
    key = f"{route}?{urlencode(sorted(query.items()))}"
    if key not in cache:
        for attempt in range(5):
            time.sleep(1.05 if attempt == 0 else 20 * attempt)
            try:
                with urlopen(Request(f"{API}/{key}", headers={"User-Agent": "foray-pipeline"}), timeout=60) as r:
                    cache[key] = json.load(r)["results"]
                break
            except OSError as error:
                if attempt == 4:
                    raise
                print("retrying:", error, flush=True)
    return cache[key]


def state_ids(cache, states):
    """iNaturalist's numbers for the US states, matched on their names."""
    found = {}
    for code, name in states.items():
        options = [p for p in ask(cache, "places/autocomplete", q=name, per_page=20)
                   if p.get("admin_level") == 10 and 1 in (p.get("ancestor_place_ids") or []) and p["name"] == name]
        assert options, name
        found[code] = options[0]["id"]
    return found


def slim(cache):
    """Place and taxon answers are huge; keep only what's read back."""
    for key, results in cache.items():
        if key.startswith("places"):
            cache[key] = [{k: p.get(k) for k in ("id", "name", "admin_level", "ancestor_place_ids")} for p in results]
        elif key.startswith("taxa"):
            cache[key] = [{k: t.get(k) for k in ("id", "name", "rank", "is_active")} for t in results]


def main():
    cache = json.load(open(CACHE)) if os.path.exists(CACHE) else {}
    states = {f["properties"]["code"]: f["properties"]["name"]
              for f in json.load(open(os.path.join(HERE, "..", "data", "us.json"), encoding="utf8"))["states"]["features"]}
    wanted = {s for _, text in REGIONS.values() for s in text.split()}
    ids = state_ids(cache, {c: n for c, n in states.items() if c in wanted})
    assert wanted == set(ids), wanted ^ set(ids)

    photos = json.load(open(PHOTOS, encoding="utf8"))
    known = {e[0] for _, entries, _ in GROUPS for e in entries}
    assert set(COOKING) <= known, set(COOKING) - known
    assert {e[0] for e in MUSHROOMS} <= set(COOKING), {e[0] for e in MUSHROOMS} - set(COOKING)
    species = []
    for group, entries, fruiting in GROUPS:
        for ident, name, latin, use, habitat, look, confused, *rest in entries:
            taxa = []
            for wantedname in latin:
                match = [t for t in ask(cache, "taxa", q=wantedname, per_page=10, is_active="true") if t["name"] == wantedname]
                taxa += match[:1]
            if not taxa:
                raise SystemExit(f"iNaturalist doesn't know any of {latin}")
            fewest = FEWEST_FRUIT if fruiting else FEWEST_TRUFFLE if ident.startswith("truffle") else FEWEST
            missing = set(latin) - {t["name"] for t in taxa}
            found = {}
            for region, (_, text) in REGIONS.items():
                months = ask(cache, "observations/histogram", taxon_id=",".join(str(t["id"]) for t in taxa),
                             place_id=",".join(str(ids[s]) for s in text.split()), quality_grade="research",
                             interval="month_of_year", **(FRUITING if fruiting else {}))["month_of_year"]
                counts = [months.get(str(m), 0) for m in range(1, 13)]
                if sum(counts) >= fewest:
                    found[region] = dict(seen=sum(counts), months=[m + 1 for m, n in enumerate(counts) if n >= IN_SEASON * max(counts)])
            print(f"{name}: {', '.join(f'{r} {v['seen']}' for r, v in found.items()) or 'NOWHERE'}" + (f"  (unknown: {missing})" if missing else ""), flush=True)
            species.append(dict(id=ident, group=group, name=name, latin=", ".join(t["name"] for t in taxa[:3]) + (" and others" if len(taxa) > 3 else ""),
                                use=use, habitat=habitat, look=look, confused=confused, cooking=COOKING.get(ident), introduced=bool(rest and rest[0]), photo=photos[ident],
                                photos=f"https://www.inaturalist.org/taxa/{taxa[0]['id']}", regions=found))
            slim(cache)
            json.dump(cache, open(CACHE, "w"))

    regions = [dict(id=r, name=name, states=text.split()) for r, (name, text) in REGIONS.items()]
    json.dump(dict(regions=regions, species=species), open(OUT, "w", encoding="utf8"), ensure_ascii=False, separators=(",", ":"))
    for r in regions:
        print(r["name"], {g: sum(r["id"] in s["regions"] for s in species if s["group"] == g) for g in ("mushrooms", "berries", "plants")})


if __name__ == "__main__":
    main()
