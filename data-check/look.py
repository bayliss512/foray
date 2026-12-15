import duckdb
c=duckdb.connect(); c.execute("LOAD spatial")
for t in ["division_area","segment","land_cover","land","land_use","water","infrastructure","place"]:
    print("\n##",t); print([(r[0],r[1][:70]) for r in c.execute(f"DESCRIBE SELECT * FROM '../pipeline/cache/{t}.parquet'").fetchall()])
def q(s): print(); [print(r) for r in c.execute(s).fetchall()]
q("SELECT names.primary,subtype,class,region FROM '../pipeline/cache/division_area.parquet' WHERE subtype='county'")
q("SELECT subtype,class,count(*) n FROM '../pipeline/cache/segment.parquet' GROUP BY ALL ORDER BY n DESC LIMIT 35")
q("SELECT subtype,count(*) n FROM '../pipeline/cache/land_cover.parquet' GROUP BY ALL ORDER BY n DESC")
for t in ["land","land_use","water","infrastructure"]:
    q(f"SELECT '{t}',subtype,class,count(*) n FROM '../pipeline/cache/{t}.parquet' GROUP BY ALL ORDER BY n DESC LIMIT 28")
for pat in ["Fontenelle Forest","Zorinsky","Chalco","Keystone Trail"]:
    for t in ["land_use","land","water","place","segment"]:
        q(f"SELECT '{t}',names.primary,{'subtype,class' if t!='place' else 'confidence'},count(*) FROM '../pipeline/cache/{t}.parquet' WHERE names.primary ILIKE '%{pat}%' GROUP BY ALL LIMIT 8")
