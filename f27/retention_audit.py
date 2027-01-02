"""Adatmegőrzés-audit (a tulaj, 2027.01.02.): meddig visszamenőleg egyeztethetők a számlák. Kézzel indul, CSAK OLVAS.
Mindkét Supabase-projektben minden tábla mérete, sorszáma, legrégebbi és legújabb sora, a törlő időzítők, és körönként a
napi, órás és nyers energiaadat lefedettsége. Az eredmény titkosítva: data/retention.json.enc; a logba csak darabszám."""
from __future__ import annotations

import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from .crypto import password_from_env, write_encrypted_json
from .migrate import project_ref, run_sql

OUT = Path("data/retention.json.enc")
TIME_COLS = ("ts", "t", "hour", "day", "t0", "at", "created_at", "start_date", "updated_at")

TABLES = """select c.relname as name, pg_total_relation_size(c.oid) as bytes,
  (select json_agg(json_build_array(a.attname, format_type(a.atttypid, null))) from pg_attribute a
    where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as cols
  from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 2 desc"""
COVER = {
    "energy_daily": "select pink, source, min(day) as first, max(day) as last, count(*) as n, round(sum(kwh)::numeric, 1) as kwh from public.energy_daily group by 1, 2 order by 1, 2",
    "energy_days": "select pink, day, round(kwh::numeric, 2) as kwh, source from public.energy_daily order by 1, 2",
    "metrics_hourly": "select pink, (hour at time zone 'Europe/Budapest')::date as day, count(*) as n, round(sum(kwh)::numeric, 2) as kwh from public.metrics_hourly group by 1, 2 order by 1, 2",
    "tuya_log": "select pink, (ts at time zone 'Europe/Budapest')::date as day, count(*) as n from public.tuya_log group by 1, 2 order by 1, 2",
    "weather": "select min(ts) as first, max(ts) as last, count(*) as n from public.weather_hourly where not is_forecast",
    "cron": "select jobname, schedule from cron.job order by 1",
    "cron_rows": "select count(*) as n, pg_total_relation_size('cron.job_run_details') as bytes, min(start_time) as first from cron.job_run_details",
    # mennyi sor lenne, ha csak az állapotváltozások maradnának meg örökre (kapcsoló, fokozat, mozgás, robot, elem)
    "changes": """with r as (select pink, ts, pg_column_size(status) as b, (select jsonb_object_agg(k, v) from jsonb_each(status) e(k, v)
        where k ~ '^(switch|state$|pir|battery|va_battery|error_key|doorcontact)') as st from public.device_status),
      l as (select *, lag(st) over (partition by pink order by ts) as p from r)
      select pink, count(*) as rows, count(*) filter (where st is not null and st is distinct from p) as changes, min(ts) as first,
      sum(b) as bytes from l group by 1 order by 1""",
    "fks": """select conrelid::regclass::text as tbl, confrelid::regclass::text as ref, confdeltype as del from pg_constraint
      where contype = 'f' and connamespace = 'public'::regnamespace order by 1""",
    "db": "select pg_database_size(current_database()) as bytes",
}


def audit(ref: str, tok: str) -> dict:
    out: dict = {"tables": []}
    for t in run_sql(ref, tok, TABLES):
        cols = {c[0]: c[1] for c in t.get("cols") or []}
        col = next((c for c in TIME_COLS if c in cols and cols[c].startswith(("timestamp", "date"))), None)
        q = f"select count(*) as n{f', min({col}) as first, max({col}) as last' if col else ''} from public.\"{t['name']}\""
        out["tables"].append({"name": t["name"], "bytes": t["bytes"], "col": col, **run_sql(ref, tok, q)[0]})
    for k, q in COVER.items():
        try:
            out[k] = run_sql(ref, tok, q)
        except RuntimeError as e:
            out[k] = {"error": str(e)[:120]}
    return out


def main() -> int:
    tok, res = os.environ["SUPABASE_ACCESS_TOKEN"], {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    for name, var in (("f27", "SUPABASE_URL"), ("o2b", "O2B_SUPABASE_URL")):
        res[name] = audit(project_ref(os.environ[var]), tok)
        bad = sum(1 for k in COVER if isinstance(res[name][k], dict))
        print(f"{name.upper()}: {len(res[name]['tables'])} tábla, {bad} sikertelen lekérdezés")
    write_encrypted_json(OUT, res, password_from_env())
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
