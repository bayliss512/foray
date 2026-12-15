"""Estimate the S3 transfer for Douglas + Sarpy from parquet row-group statistics, before downloading."""
import duckdb, time
REL="2026-11-18.0"
W,S,E,N=-96.48,40.98,-95.84,41.40
TYPES=[("transportation","segment"),("base","land_cover"),("base","land"),("base","land_use"),("base","water"),("base","infrastructure"),("places","place"),("divisions","division_area")]
c=duckdb.connect()
c.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
tot=0
for th,ty in TYPES:
    t=time.time()
    p=f"s3://overturemaps-us-west-2/release/{REL}/theme={th}/type={ty}/*"
    q=f"""WITH m AS (SELECT file_name f,row_group_id g,path_in_schema p,total_compressed_size sz,
      try_cast(stats_min_value AS DOUBLE) lo, try_cast(stats_max_value AS DOUBLE) hi FROM parquet_metadata('{p}')),
    r AS (SELECT f,g,sum(sz) sz,
      min(lo) FILTER (replace(p,' ','')='bbox,xmin') x0, max(hi) FILTER (replace(p,' ','')='bbox,xmax') x1,
      min(lo) FILTER (replace(p,' ','')='bbox,ymin') y0, max(hi) FILTER (replace(p,' ','')='bbox,ymax') y1
      FROM m GROUP BY f,g)
    SELECT count(*), count(*) FILTER (x0 IS NULL), count(*) FILTER (x0<={E} AND x1>={W} AND y0<={N} AND y1>={S}),
      coalesce(sum(sz) FILTER (x0<={E} AND x1>={W} AND y0<={N} AND y1>={S}),0)/1e6 FROM r"""
    n,nul,hit,mb=c.execute(q).fetchone(); tot+=mb
    print(f"{ty:15} groups={n} nostats={nul} overlapping={hit} MB={mb:.1f} ({time.time()-t:.0f}s)",flush=True)
print("TOTAL MB",round(tot,1))
