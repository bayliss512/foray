"""Decide whether a person on foot may use a segment, from Overture's access_restrictions."""

# OSM "access=private" and similar arrive as: allowed, but only when recognized as one of these.
RESTRICTED_GROUPS = {"as_private", "as_employee", "as_student", "as_permitted", "as_customer"}


def denied_ranges(rules):
    """Return the parts of a segment closed to walkers, as (start, end) fractions of its length.

    A rule that names foot travel beats a general one, because OSM's foot=yes overrides
    access=private. Rules that only concern vehicles, bicycles or one-way traffic are ignored.
    """
    general, foot = [], []
    for rule in rules or []:
        when = rule.get("when") or {}
        modes = when.get("mode")
        if when.get("vehicle") or when.get("heading") or when.get("during"):
            continue
        if modes and "foot" not in modes:
            continue
        restricted = bool(RESTRICTED_GROUPS & set(when.get("recognized") or []))
        closed = rule["access_type"] == "denied" or restricted
        span = tuple(rule.get("between") or (0.0, 1.0))
        (foot if modes else general).append((closed, span))

    closed = [span for is_closed, span in foot if is_closed]
    opened = [span for is_closed, span in foot if not is_closed]
    for is_closed, span in general:
        if is_closed:
            closed.extend(_subtract(span, opened))
    return closed


def _subtract(span, holes):
    parts = [span]
    for lo, hi in holes:
        nxt = []
        for a, b in parts:
            if hi <= a or lo >= b:
                nxt.append((a, b))
                continue
            if a < lo:
                nxt.append((a, lo))
            if hi < b:
                nxt.append((hi, b))
        parts = nxt
    return parts


def is_closed(a, b, closed):
    """True if any meaningful part of the stretch a..b is closed."""
    return any(min(b, hi) - max(a, lo) > 1e-6 for lo, hi in closed)
