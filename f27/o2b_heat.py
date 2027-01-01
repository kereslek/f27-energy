"""O2B gázfűtés: a termosztát (H1) és a szobahőmérők sorai TITKOSÍTVA a data/o2b/heat.json.enc-be, a tizedes szabályzás
értékeléséhez és hangolásához (tools/heat_model_check.py). Kézzel indul, csak olvas; a publikus logba csak darabszám kerül."""
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .crypto import password_from_env, write_encrypted_json
from .heatup import paged
from .supa import SupabaseRest

OUT = Path("data/o2b/heat.json.enc")


def main() -> int:
    sb, pw = SupabaseRest.from_env(), password_from_env()
    since = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    h1 = paged(sb, "device_status", "ts,status", pink="eq.H1", ts=f"gte.{since}", order="ts.asc")
    th = [{"pink": r["pink"], "ts": r["ts"], "t": (r.get("status") or {}).get("va_temperature")}
          for r in paged(sb, "device_status", "pink,ts,status", pink="in.(T1,T2,T3,T4,T5,T6,T7,T8)", ts=f"gte.{since}", order="ts.asc")]
    hh = paged(sb, "heat_hourly", "*", order="hour.asc,fine.asc")
    wx = paged(sb, "weather_hourly", "ts,temp,radiation,is_forecast", ts=f"gte.{since}", order="ts.asc")
    log = paged(sb, "heat_log", "*", ts=f"gte.{since}", order="ts.asc")
    rooms = paged(sb, "room_log", "*", ts=f"gte.{since}", order="ts.asc,pink.asc")
    runs = sb.select("heat_runs", "*", order="t0.asc")
    state = sb.select("heat_state", "*")
    cmds = [{k: v for k, v in r.items() if k != "created_by"} for r in sb.select("heat_cmd", "*", order="id.desc", limit="60")]
    write_encrypted_json(OUT, {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"), "h1": h1, "thermo": th,
                               "hourly": hh, "weather": wx, "state": state, "log": log, "rooms": rooms, "runs": runs, "cmds": cmds}, pw)
    print(f"Termosztát-sorok: {len(h1)}, hőmérő-sorok: {len(th)}, órás sorok: {len(hh)}, időjárás-órák: {len(wx)}, "
          f"napló: {len(log)}, szoba-napló: {len(rooms)}, fűtések: {len(runs)}, kérések: {len(cmds)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
