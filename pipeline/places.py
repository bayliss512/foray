"""Practical places around a walk: somewhere to park, eat, refill or camp, with contact details where Overture has them."""
from layers import ELIGIBLE, Index, geoms, rows
from score import MIN_CONFIDENCE

FACILITIES = {"toilets": "toilets", "drinking_water": "drinking_water"}
# Overture's place categories, grouped into the few kinds someone on a walk would look for.
BUSINESSES = """CASE WHEN taxonomy.primary IN ('coffee_shop', 'cafe', 'tea_room') THEN 'coffee'
    WHEN taxonomy.primary IN ('ice_cream_shop', 'frozen_yogurt_shop', 'bakery', 'donut_shop') THEN 'treats'
    WHEN taxonomy.primary IN ('grocery_store', 'convenience_store', 'supermarket') THEN 'groceries'
    WHEN list_contains(taxonomy.hierarchy, 'restaurant') OR taxonomy.primary IN ('brewery', 'sandwich_shop') THEN 'food' END"""
CLOSED_TO_VISITORS = ("private", "permit", "no", "customers", "residents", "employees")
NEAR_PARK = 60  # meters


def contact(address, locality, phone, website, category=None):
    """Only what's known, so the app never shows an empty field."""
    found = dict(address=", ".join(p for p in (address, locality) if p), phone=phone, website=website,
                 category=category.replace("_", " ") if category else None)
    return {k: v for k, v in found.items() if v}


def businesses(kind, where):
    sql = f"""names.primary, {kind}, addresses[1].freeform, addresses[1].locality, phones[1],
        list_filter(websites, lambda w: w LIKE 'http%')[1], taxonomy.primary"""
    found = rows("place", f"""({where}) AND names.primary IS NOT NULL AND coalesce(operating_status, 'open') = 'open'""", sql)
    return [dict(at=g, name=name, kind=k, details=contact(*rest)) for g, name, k, *rest in found]


def stops():
    out = [dict(at=g.centroid, name=name, kind=FACILITIES[klass], details={})
           for g, klass, name in rows("infrastructure", "class IN ('toilets','drinking_water')", "class, names.primary")]
    return out + businesses(BUSINESSES, f"({BUSINESSES}) IS NOT NULL AND confidence >= 0.9")


def camps():
    found = businesses("'camp'", f"taxonomy.primary IN ('campground', 'rv_park') AND confidence >= {MIN_CONFIDENCE}")
    near = Index([f["at"] for f in found])
    mapped = rows("infrastructure", "class = 'camp_site'", "names.primary") + rows("land_use", "class = 'camp_site'", "names.primary")
    for g, name in mapped:
        # The same campground is often both a business and a mapped site.
        if not len(found) or not near.near([g.centroid], 400)[0]:
            found.append(dict(at=g.centroid, name=name, kind="camp", details={}))
    return found


def parking():
    """Lots a visitor can probably use: tagged open to the public, or untagged but at a park.

    Most untagged lots belong to a shop or office, so those are left out rather than guessed at.
    """
    parks = Index(geoms("land_use", ELIGIBLE))
    out = []
    for g, name, access, fee, style in rows("infrastructure", "class = 'parking'",
                                            "names.primary, source_tags['access'], source_tags['fee'], source_tags['parking']"):
        if access in CLOSED_TO_VISITORS or style in ("multi-storey", "underground"):
            continue
        at_park = bool(parks.near([g.centroid], NEAR_PARK)[0])
        if not at_park and access not in ("yes", "permissive", "public"):
            continue
        details = dict(access="Open to the public" if access in ("yes", "permissive", "public") else "Beside a park; access isn't tagged")
        if fee:
            details["fee"] = "Free" if fee == "no" else "Paid"
        if style in ("street_side", "lane"):
            details["style"] = "Street parking"
        out.append(dict(at=g.centroid, name=name, kind="parking", size=round(g.area), details=details))
    return out
