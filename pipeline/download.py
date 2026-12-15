"""Download the Douglas + Sarpy County slice of Overture Maps into pipeline/cache/ as parquet.

Reads Overture's public S3 bucket (no account needed). Files already in the cache are kept, so it is
safe to re-run. Overture only keeps its newest releases online; change RELEASE when this one retires.
"""
import os
import time

import duckdb

RELEASE = "2026-11-18.0"
WEST, SOUTH, EAST, NORTH = -96.48, 40.98, -95.84, 41.40
CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache")
TYPES = [
    ("divisions", "division_area"),
    ("transportation", "segment"),
    ("base", "land_cover"),
    ("base", "land"),
    ("base", "land_use"),
    ("base", "water"),
    ("base", "infrastructure"),
    ("places", "place"),
    ("buildings", "building"),
]


def main():
    os.makedirs(CACHE, exist_ok=True)
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET s3_region='us-west-2';")
    for theme, kind in TYPES:
        out = os.path.join(CACHE, f"{kind}.parquet").replace("\\", "/")
        if os.path.exists(out):
            print(f"{kind}: already cached")
            continue
        started = time.time()
        src = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={kind}/*"
        con.execute(f"""
            COPY (SELECT * FROM read_parquet('{src}')
                  WHERE bbox.xmin <= {EAST} AND bbox.xmax >= {WEST}
                    AND bbox.ymin <= {NORTH} AND bbox.ymax >= {SOUTH})
            TO '{out}.part' (FORMAT parquet)""")
        os.replace(out + ".part", out)
        print(f"{kind}: {os.path.getsize(out) / 1e6:.1f} MB in {time.time() - started:.0f}s", flush=True)


if __name__ == "__main__":
    main()
