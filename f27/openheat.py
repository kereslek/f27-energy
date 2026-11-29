"""Nyitott ablak fűtés közben: utólagos, percre pontos eseménylista (a tulaj kérése, 2026.11.29).

Miért kell: az élő szabály (alerts.py, open_heat) csak az adatgyűjtés pillanatában néz rá a
lakásra, a GitHub pedig az ütemezett futást órákra is visszafogja. A naplókban viszont minden
benne van a pontos idővel:
  - ablakok: device_status sorok (a Tuya-naplóból, status._src = "log", és a pillanatképek),
  - kályha (X5) és klíma (X9) teljesítménye: tuya_log, cur_power (minden jelentés).
Ebből számoljuk ki, mikor volt nyitva ablak úgy, hogy közben a kályha fűtött vagy a klíma ment.

Kimenet (episodes): [{start, end (None = még tart), windows [név], sources ['kályha 3 kW', ...],
kw_max, kwh, minutes}], időrendben. Csak jelez, semmit nem kapcsol. A publikus logba csak darabszám.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .alerts import (MAP_URL, OPENINGS, SENDERS, TAG, _scale, channels_ready, dispatch, merge_config,
                     open_of, parse_ts)
from .site import SITE
from .supa import SupabaseError

BUDAPEST = SITE.tz
HEAT = {"X5": ("kályha", 200.0), "X9": ("klíma", 100.0)}   # kör: (név, ennyi W fölött "megy")
STOVE_FT = 60.9                    # B keret felett, bruttó Ft/kWh (a brief szerint 2026)
AC_FT = 70.1                       # A1 keret felett
MIN_SEC = 60                       # ennél rövidebb átfedés nem esemény (pl. 20 mp-es szellőztetés)
MERGE_SEC = 120                    # két esemény ennél kisebb szünettel egynek számít
LOOKBACK = timedelta(hours=12)     # az időszak előtti utolsó állapot kereséséhez


def _windows(watch_kitchen: bool) -> dict:
    return {p: n for p, n in OPENINGS.items() if p != "5" and (watch_kitchen or p != "7")}


# ----------------------------------------------------------------------------- tiszta számolás

def _steps(points: list[tuple[datetime, object]]) -> list[tuple[datetime, object]]:
    """Időrendbe tett lépcsős függvény, az egymás utáni azonos értékek összevonva."""
    out: list[tuple[datetime, object]] = []
    for t, v in sorted(points, key=lambda x: x[0]):
        if out and out[-1][1] == v:
            continue
        out.append((t, v))
    return out


def _value_at(steps, t):
    v = None
    for ts, x in steps:
        if ts > t:
            break
        v = x
    return v


def episodes(contacts: dict, power: dict, a: datetime, b: datetime, names: dict | None = None) -> list[dict]:
    """contacts: pink -> [(ts, nyitva bool)], power: kör -> [(ts, W)]. Az [a, b] időszak eseményei.
    Egy esemény addig tart, amíg legalább egy figyelt ablak nyitva van ÉS legalább egy hőforrás megy."""
    names = names or OPENINGS
    cs = {p: _steps(v) for p, v in contacts.items() if p in names}
    ps = {k: _steps(v) for k, v in power.items() if k in HEAT}
    cuts = {a, b}
    for st in list(cs.values()) + list(ps.values()):
        cuts.update(t for t, _ in st if a < t < b)
    cuts = sorted(cuts)
    segs = []
    for t0, t1 in zip(cuts, cuts[1:]):
        opened = [p for p, st in cs.items() if _value_at(st, t0) is True]
        watts = {k: _value_at(st, t0) for k, st in ps.items()}
        run = {k: w for k, w in watts.items() if isinstance(w, (int, float)) and w >= HEAT[k][1]}
        if opened and run:
            segs.append((t0, t1, opened, run))
    out: list[dict] = []
    for t0, t1, opened, run in segs:
        sec = (t1 - t0).total_seconds()
        if out and (t0 - out[-1]["_end"]).total_seconds() <= MERGE_SEC:
            e = out[-1]
        else:
            e = {"start": t0, "_end": t0, "pinks": [], "kw": {}, "kwh": {}, "sec": 0.0}
            out.append(e)
        e["_end"] = t1
        e["sec"] += sec
        for p in opened:
            if p not in e["pinks"]:
                e["pinks"].append(p)
        for k, w in run.items():
            e["kw"][k] = max(e["kw"].get(k, 0.0), w / 1000)
            e["kwh"][k] = e["kwh"].get(k, 0.0) + w / 1000 * sec / 3600
    res = []
    for e in out:
        if e["sec"] < MIN_SEC:
            continue
        ongoing = e["_end"] >= b and any(_value_at(cs[p], b) is True for p in e["pinks"])
        srcs = [f"{HEAT[k][0]} (max {round(e['kw'][k], 1):g} kW)".replace(".", ",") for k in HEAT if k in e["kw"]]
        ft = e["kwh"].get("X5", 0.0) * STOVE_FT + e["kwh"].get("X9", 0.0) * AC_FT
        res.append({"start": e["start"], "end": None if ongoing else e["_end"],
                    "minutes": round(e["sec"] / 60), "pinks": sorted(e["pinks"], key=int),
                    "windows": [names[p] for p in sorted(e["pinks"], key=int)], "sources": srcs,
                    "kw_max": round(max(e["kw"].values()), 2), "kwh": round(sum(e["kwh"].values()), 2),
                    "ft": round(ft)})
    return res


def _hm(t: datetime) -> str:
    return t.astimezone(BUDAPEST).strftime("%H:%M")


def describe(e: dict, now: datetime | None = None) -> str:
    span = f"{_hm(e['start'])}-{_hm(e['end'])}" if e["end"] else f"{_hm(e['start'])} óta (még tart)"
    win = " + ".join(e["windows"])
    return f"{span}, {e['minutes']} perc: {win} nyitva, közben {' és '.join(e['sources'])}"


def lines(eps: list[dict]) -> list[str]:
    """Az esti levél NYITOTT ABLAK + FŰTÉS dobozának sorai (üres lista: nem volt ilyen)."""
    if not eps:
        return []
    out = []
    for n, e in enumerate(eps, 1):
        out.append(f"{n}. {describe(e)}")
        out.append(f"   közben {str(e['kwh']).replace('.', ',')} kWh, ~{e['ft']} Ft")
    tot = sum(e["minutes"] for e in eps)
    out.append(f"Összesen {len(eps)} alkalom, {tot} perc.")
    out.append("A kályha hője nagyrészt az ablakon megy ki.")
    return out


# ----------------------------------------------------------------------------- Supabase

def _paged(sb, table, cols, **flt):
    rows, off = [], 0
    while True:
        part = sb.select(table, cols, offset=str(off), limit="1000", **flt)
        rows += part
        if len(part) < 1000:
            return rows
        off += 1000


def fetch(sb, a: datetime, b: datetime, watch_kitchen: bool = False) -> tuple[dict, dict, dict]:
    """(contacts, power, names) az [a - LOOKBACK, b] időszakra."""
    names = _windows(watch_kitchen)
    since = (a - LOOKBACK).isoformat()
    contacts: dict = {p: [] for p in names}
    rows = _paged(sb, "device_status", "pink,ts,status", pink=f"in.({','.join(names)})",
                  ts=f"gte.{since}", order="ts.asc")
    for r in rows:
        t, o = parse_ts(r.get("ts")), open_of(r.get("status") or {})
        if t is not None and o is not None and t <= b and r.get("pink") in contacts:
            contacts[r["pink"]].append((t, o))
    meta = {d["pink"]: d.get("meta") for d in sb.select("devices", "pink,meta", pink=f"in.({','.join(HEAT)})")}
    power: dict = {k: [] for k in HEAT}
    rows = _paged(sb, "tuya_log", "pink,ts,code,value", pink=f"in.({','.join(HEAT)})",
                  code="in.(cur_power,switch)", ts=f"gte.{since}", order="ts.asc")
    for r in rows:
        t, v = parse_ts(r.get("ts")), r.get("value")
        if t is None or v is None or t > b or r.get("pink") not in power:
            continue
        if r["code"] == "switch":
            if float(v) == 0:
                power[r["pink"]].append((t, 0.0))
            continue
        sc = _scale(meta.get(r["pink"]), "cur_power")
        power[r["pink"]].append((t, float(v) / 10 ** (1 if sc is None else sc)))
    return contacts, power, names


def day_episodes(sb, now: datetime, watch_kitchen: bool = False) -> list[dict]:
    """A mai (budapesti) nap eseményei most-ig."""
    loc = now.astimezone(BUDAPEST)
    a = datetime(loc.year, loc.month, loc.day, tzinfo=BUDAPEST).astimezone(timezone.utc)
    c, p, n = fetch(sb, a, now, watch_kitchen)
    return episodes(c, p, a, now, n)


def run_openheat(sb, now: datetime | None = None, environ=None, senders: dict | None = None) -> dict:
    """Az adatgyűjtő minden körében: a legutóbbi 24 óra LEZÁRULT eseményeiről egy push, ha még nem
    ment róluk (az alert_log 'open_heat_log:<kezdet>' sora a jel). A még tartó eseményt az élő szabály
    (open_heat) kezeli; ha arról az esemény ideje alatt ment riasztás, itt nem jelzünk újra."""
    import os
    now = now or datetime.now(timezone.utc)
    environ = os.environ if environ is None else environ
    res = {"episodes": 0, "sent": 0, "error": False, "note": ""}
    try:
        srow = sb.select("alert_settings", "config", id="eq.1")
        cfg = merge_config(srow[0].get("config") if srow else None)
        a = now - timedelta(hours=24)
        c, p, n = fetch(sb, a, now, cfg["watchKitchen"])
        eps = episodes(c, p, a, now, n)
        res["episodes"] = len(eps)
        done = [e for e in eps if e["end"] is not None and e["minutes"] >= cfg["openHeat"]["minutes"]]
        if not cfg["openHeat"]["on"] or not done:
            res["note"] = f"Nyitott ablak + fűtés: {len(eps)} esemény 24 órában."
            return res
        logs = sb.select("alert_log", "rule_key,ts,kind", ts=f"gte.{(a - timedelta(hours=1)).isoformat()}",
                         rule_key="like.open_heat*", limit="500")
        seen = {r["rule_key"] for r in logs}
        live = [parse_ts(r["ts"]) for r in logs if r["rule_key"].startswith("open_heat:") and r.get("kind") == "fired"]
        new = []
        for e in done:
            key = f"open_heat_log:{int(e['start'].timestamp())}"
            if key in seen or any(t and e["start"] <= t <= e["end"] + timedelta(minutes=1) for t in live):
                continue
            new.append((key, e))
        if not new:
            res["note"] = f"Nyitott ablak + fűtés: {len(eps)} esemény 24 órában, új nincs."
            return res
        body = "\n".join(f"- {describe(e)} (~{e['ft']} Ft)" for _, e in new)
        title = (f"{TAG}: nyitott ablaknál fűtöttek" if len(new) == 1
                 else f"{TAG}: {len(new)}× nyitott ablaknál fűtöttek")
        msg = {"title": title, "body": body + "\n\nUtólag, a naplókból. Térkép: " + MAP_URL,
               "plain": title + "\n" + body, "priority": "default", "tags": "window"}
        channels = channels_ready(cfg, environ)
        errs: list = []
        ok = dispatch(msg, channels, environ, dict(SENDERS, **(senders or {})), errs) if channels else []
        label = ",".join(ok) if ok else ("hiba" if channels else "nincs beállított csatorna")
        if ok or not channels:
            sb.insert("alert_log", [{"rule_key": k, "kind": "fired", "text": f"{TAG}: utólag: {describe(e)}."[:1000],
                                     "channels": label, "ts": now.isoformat()} for k, e in new])
        res["sent"] = 1 if ok else 0
        res["error"] = bool(errs)
        res["note"] = f"Nyitott ablak + fűtés: {len(eps)} esemény 24 órában, {len(new)} új jelezve."
    except SupabaseError as e:
        res["error"], res["note"] = True, f"Nyitott ablak + fűtés: HIBA ({e.code})."
    return res
