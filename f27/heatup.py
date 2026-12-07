"""Felfűtési modell: mennyi idő kell a lakás felfűtéséhez a kinti hőmérséklet függvényében
(a tulaj kérése, 2026.12.07). Csak olvas, semmit nem kapcsol.

export: a Supabase-ből a szobák és a kályha órás adatai (metrics_hourly: 1, 2, 3, 4 hőmérő; X5 kályha,
X9 klíma kWh), a kinti időjárás (weather_hourly, az előrejelzéssel együtt) és az ablakok
nyitás/csukás eseményei (device_status 7-10) TITKOSÍTVA a data/heatup.json.enc-be.
A publikus logba csak darabszám kerül.
"""

from __future__ import annotations

import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .crypto import password_from_env, write_encrypted_json
from .supa import SupabaseRest

OUT = Path("data/heatup.json.enc")
PINKS = ("1", "2", "3", "4", "X5", "X9")
WINDOWS = ("7", "8", "9", "10")
SINCE = "2026-11-01T00:00:00+00:00"


def paged(sb, table, cols, **flt):
    rows, off = [], 0
    while True:
        part = sb.select(table, cols, offset=str(off), limit="1000", **flt)
        rows += part
        if len(part) < 1000:
            return rows
        off += 1000


def export() -> int:
    sb = SupabaseRest.from_env()
    pw = password_from_env()
    mh = paged(sb, "metrics_hourly", "pink,hour,kwh,w_max,temp_avg,temp_min,temp_max,n",
               pink=f"in.({','.join(PINKS)})", hour=f"gte.{SINCE}", order="hour.asc")
    wx = paged(sb, "weather_hourly", "ts,temp,wind,radiation,cloud,is_forecast", ts=f"gte.{SINCE}", order="ts.asc")
    ds = paged(sb, "device_status", "pink,ts,status", pink=f"in.({','.join(WINDOWS)})", ts=f"gte.{SINCE}",
               order="ts.asc")
    win = [{"pink": r["pink"], "ts": r["ts"], "open": (r.get("status") or {}).get("doorcontact_state")}
           for r in ds if isinstance((r.get("status") or {}).get("doorcontact_state"), bool)]
    write_encrypted_json(OUT, {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                               "metrics_hourly": mh, "weather_hourly": wx, "windows": win}, pw)
    print(f"Órás sorok: {len(mh)}, időjárás-órák: {len(wx)}, ablakesemények: {len(win)}")
    return 0


if __name__ == "__main__":
    sys.exit(export() if (sys.argv[1:] or ["export"])[0] == "export" else 1)
