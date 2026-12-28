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
PINKS = ("1", "2", "3", "4", "12", "13", "X5", "X7", "X8", "X9")   # X7 bojler, X8 főzés: jelenlét-jelek
WINDOWS = ("5", "7", "8", "9", "10")   # 5 = bejárati ajtó (érkezés)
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
    win = [{"pink": r["pink"], "ts": r["ts"], "open": (r.get("status") or {}).get("doorcontact_state"),
            "bat": (r.get("status") or {}).get("battery_percentage"),
            "src": (r.get("status") or {}).get("_src")}
           for r in ds if isinstance((r.get("status") or {}).get("doorcontact_state"), bool)]
    # nyers hőmérő-sorok (változáskor és óránként): a gázkonvektor felismeréséhez (12-es polc vs 1-es)
    raw = paged(sb, "device_status", "pink,ts,status", pink="in.(1,2,3,4,12,13)",
                ts=f"gte.{(datetime.now(timezone.utc) - timedelta(days=30)).isoformat()}", order="ts.asc")
    thermo = [{"pink": r["pink"], "ts": r["ts"], "t": (r.get("status") or {}).get("va_temperature"),
               "h": (r.get("status") or {}).get("va_humidity", (r.get("status") or {}).get("humidity_value")), "upd": (r.get("status") or {}).get("_upd"), "chg": (r.get("status") or {}).get("_chg")}
              for r in raw]
    try:                                    # elemtábla (f27/battery.py): a becslések ellenőrzéséhez
        bat = sb.select("battery_status", "*")
    except Exception:                       # noqa: BLE001 - régi séma vagy hiányzó tábla: kimarad
        bat = []
    try:                                    # jelenlét (024): a gyors gyűjtő jelei
        pres = sb.select("presence", "*")
    except Exception:                       # noqa: BLE001
        pres = []
    try:                                    # foglalások (múlt és jövő): a foglalási minták elemzéséhez
        books = sb.select("bookings", "source,kind,start_date,end_date,seen_at", order="start_date.asc")
    except Exception:                       # noqa: BLE001
        books = []
    try:                                    # előzmény és látogatások (026)
        hist = sb.select("booking_hist_v", "*", order="start_date.asc")
        visits = sb.select("presence_visits", "*", order="start_at.asc")
    except Exception:                       # noqa: BLE001
        hist, visits = [], []
    # a kályhakapcsoló és a mért körök nyers sorai (kályha, bojler, főzés): percre közeli idővonalhoz
    circ = paged(sb, "device_status", "pink,ts,status", pink="in.(P,X5,X7,X8)",
                 ts=f"gte.{(datetime.now(timezone.utc) - timedelta(days=7)).isoformat()}", order="ts.asc")
    circ = [{"pink": r["pink"], "ts": r["ts"], "st": r.get("status")} for r in circ]
    write_encrypted_json(OUT, {"generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                               "metrics_hourly": mh, "weather_hourly": wx, "windows": win, "battery": bat,
                               "thermo": thermo, "presence": pres, "circuits": circ,
                               "bookings": books, "booking_hist": hist, "visits": visits}, pw)
    print(f"Órás sorok: {len(mh)}, időjárás-órák: {len(wx)}, ablakesemények: {len(win)}, hőmérő-sorok: {len(thermo)}")
    return 0


def series(data: dict) -> dict:
    """Órás, hézagmentes sorok: nagy szoba (2), kis szoba (1), kályhatest (3), kint, kályha kWh (X5)."""
    P = datetime.fromisoformat
    hrs = sorted({P(r["hour"]) for r in data["metrics_hourly"]})
    h0, n = hrs[0], int((hrs[-1] - hrs[0]).total_seconds() // 3600) + 1
    ix = lambda t: int((t - h0).total_seconds() // 3600)
    out = {k: [None] * n for k in ("2", "1", "3", "out", "kwh")}
    for r in data["metrics_hourly"]:
        i = ix(P(r["hour"]))
        if r["pink"] in ("1", "2", "3") and r.get("temp_avg") is not None:
            out[r["pink"]][i] = float(r["temp_avg"])
        if r["pink"] == "X5" and r.get("kwh") is not None:
            out["kwh"][i] = float(r["kwh"])
    for r in data["weather_hourly"]:
        i = ix(P(r["ts"]))
        if 0 <= i < n and r.get("temp") is not None:
            out["out"][i] = float(r["temp"])
    for k in ("2", "1", "3", "out"):                     # rövid hézagok lineárisan
        a = out[k]
        known = [i for i, v in enumerate(a) if v is not None]
        for j, m in zip(known, known[1:]):
            if 1 < m - j <= 8:
                for q in range(j + 1, m):
                    a[q] = a[j] + (a[m] - a[j]) * (q - j) / (m - j)
    out["h0"], out["n"] = h0, n
    return out


def episodes(s: dict, off_hours: int = 6, max_hours: int = 36) -> list[dict]:
    """Felfűtések: a kályha legalább off_hours órát állt (< 0,2 kWh/óra), aztán elindult.
    Mennyi óra kellett a nagy szobának +1 és +2 °C-hoz, mekkora átlagos teljesítménnyel, milyen kinti
    hőmérsékletnél. Ebből tanul a rendszer: minden új felfűtés új sort ad."""
    kwh, t2, out, n = s["kwh"], s["2"], s["out"], s["n"]
    res, i = [], off_hours
    while i < n:
        idle = all((kwh[j] or 0) < 0.2 for j in range(i - off_hours, i))
        if idle and (kwh[i] or 0) >= 0.5 and t2[i] is not None:
            start, hit = t2[i], {}
            for j in range(i, min(n, i + max_hours)):
                if t2[j] is None:
                    continue
                for d in (1, 2):
                    if d not in hit and t2[j] - start >= d:
                        hit[d] = j - i
            span = range(i, min(n, i + (hit.get(2) or max_hours)))
            kw = [kwh[j] or 0 for j in span]
            ot = [out[j] for j in span if out[j] is not None]
            res.append({"start": (s["h0"] + timedelta(hours=i)).isoformat(), "t_start": round(start, 1),
                        "kw_avg": round(sum(kw) / len(kw), 2), "out_avg": round(sum(ot) / len(ot), 1) if ot else None,
                        "h_plus1": hit.get(1), "h_plus2": hit.get(2)})
            i += 12
            continue
        i += 1
    return res


def cooldowns(s: dict, hours: int = 24) -> list[dict]:
    """Kihűlések: a kályha legalább `hours` órán át állt; a nagy szoba és a kályhatest változása."""
    kwh, t2, t3, out, n = s["kwh"], s["2"], s["3"], s["out"], s["n"]
    res, i = [], 1
    while i < n - hours:
        if (kwh[i - 1] or 0) >= 0.5 and all((kwh[j] or 0) < 0.2 for j in range(i, i + hours)) \
                and None not in (t2[i], t2[i + hours - 1], t3[i], t3[i + hours - 1]):
            ot = [out[j] for j in range(i, i + hours) if out[j] is not None]
            res.append({"start": (s["h0"] + timedelta(hours=i)).isoformat(), "hours": hours,
                        "room": [round(t2[i], 1), round(t2[i + hours - 1], 1)],
                        "stove": [round(t3[i], 1), round(t3[i + hours - 1], 1)],
                        "out_avg": round(sum(ot) / len(ot), 1) if ot else None})
            i += hours
            continue
        i += 1
    return res


if __name__ == "__main__":
    sys.exit(export() if (sys.argv[1:] or ["export"])[0] == "export" else 1)
