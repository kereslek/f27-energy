"""Foglaltság a Supabase-be: az Airbnb (és ha van, a Booking) naptárexport (iCal, .ics).

Az adatgyűjtő (f27.collect) minden futásakor meghívja, de ténylegesen csak akkor tölti le
a naptárt, ha a legutóbbi letöltés 55 percnél régebbi: így óránként egy letöltés forrásonként.

A naptár linkje titkos tokent tartalmaz, ezért csak GitHub Secrets-ben él:
  AIRBNB_ICAL_URL   Airbnb > Naptár > Elérhetőség > Naptárak összekapcsolása > Naptár exportálása
  BOOKING_ICAL_URL  (nem kötelező) a Booking.com extranet naptárexportja

Az Airbnb exportjában:
  SUMMARY "Reserved"                -> kind = 'reservation' (Airbnb-vendég)
  SUMMARY "Airbnb (Not available)"  -> kind = 'blocked' (Booking-vendég; ritkán karbantartás)

A NAPTÁRAK LOGIKÁJA (a tulaj, 2026.11.15; az Airbnb-app képernyőképeivel ellenőrizve):
  - Az Airbnb és a Booking naptára össze van kötve: a Booking-foglalások az Airbnb-appban szürke
    (nem foglalható) napként látszanak, DE AZ AIRBNB iCAL-EXPORTJÁBAN NEM SZEREPELNEK (a 2026.12.05-i,
    12-i, 17-i, 22-i és 25-i Booking-éjszakák az appban szürkék, az exportban nincsenek). Külön
    Booking-naptár (BOOKING_ICAL_URL) nem lesz: ezzel a konfigurációval dolgozunk.
  - Ami az exportban "Reserved": Airbnb-vendég. Ami "Not available": zárt (Booking vagy karbantartás).
  - 2026.11.30: a Booking-naptár is be van kötve (BOOKING_ICAL_URL), és a tulaj enyhítette a szabályt („b”):
    ha MINDKÉT naptár friss (calendar_sync, 3 órán belül; calendars_fresh) és egyikben sincs esemény, az
    éjszaka "valószínűleg üres", és jöhet óvatos javaslat. Különben marad az alábbi szabály.
  - VÉDŐSZABÁLY: ami az exportban szabad, az NEM üres, hanem ismeretlen (Booking-vendég lehet). Soha nem
    mondunk üres napot ("a lakás üres", "nincs vendég"), és nem javaslunk rá kályha- vagy bojler-
    lekapcsolást. Csak azt mondjuk ki, amit az Airbnb-naptár mutat.
  - Ellenőrzés, van-e ma vendég: Airbnb-foglalás vagy zárt nap = vendég (valószínű); egyébként
    "az Airbnb-naptárban szabad, Booking-vendég lehet".

A Booking exportjában a foglalás és a kézi lezárás nem különböztethető meg, ott minden
esemény 'reservation'.

Adatvédelem: a DESCRIPTION (foglalási link, telefonszám vége), a vendégnév és a nyers UID
soha nem kerül tárolásra. Az id a forrás + UID sha256 hash-e. A publikus logba csak
darabszám kerül (hány foglalás, hány lezárt időszak, hány törölt), dátum, link vagy név nem.
"""

from __future__ import annotations

import hashlib
import os
import urllib.request
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .site import SITE
from .supa import SupabaseError, SupabaseRest

BUDAPEST = SITE.tz
SOURCES = (("airbnb", "AIRBNB_ICAL_URL"), ("booking", "BOOKING_ICAL_URL"))
EVERY = timedelta(minutes=55)
SYNC_FRESH = timedelta(hours=3)          # ennél frissebb mindkét naptár: a szabad éjszaka "valószínűleg üres"
PAST_DAYS, FUTURE_DAYS = 30, 400
MISSING_TABLE = ("PGRST205", "42P01", "PGRST204", "42703")
MIGRATION = "supabase/migrations/004_bookings.sql"
BLOCKED_WORDS = ("not available", "unavailable", "blocked", "closed")
RESERVED_WORDS = ("reserved", "reservation", "booked")


def fetch(url: str, timeout: float = 20) -> str:
    req = urllib.request.Request(url, headers={"Accept": "text/calendar", "User-Agent": "f27-energy-collector"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", errors="replace")


def unfold(text: str) -> list[str]:
    """RFC 5545 sortördelés visszaalakítása: a szóközzel vagy tabbal kezdődő sor az előző folytatása."""
    lines: list[str] = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        elif raw:
            lines.append(raw)
    return lines


def _split(line: str) -> tuple[str, dict, str]:
    """'DTSTART;VALUE=DATE:20261110' -> ('DTSTART', {'VALUE': 'DATE'}, '20261110')."""
    head, _, value = line.partition(":")
    parts = head.split(";")
    params = {}
    for p in parts[1:]:
        k, _, v = p.partition("=")
        params[k.upper()] = v.strip('"')
    return parts[0].upper(), params, value


def parse_day(params: dict, value: str) -> date | None:
    """iCal DATE vagy DATE-TIME -> budapesti naptári nap."""
    v = value.strip()
    try:
        if params.get("VALUE", "").upper() == "DATE" or len(v) == 8:
            return datetime.strptime(v[:8], "%Y%m%d").date()
        dt = datetime.strptime(v[:15], "%Y%m%dT%H%M%S")
    except ValueError:
        return None
    if v.endswith("Z"):
        dt = dt.replace(tzinfo=timezone.utc)
    elif params.get("TZID"):
        try:
            dt = dt.replace(tzinfo=ZoneInfo(params["TZID"]))
        except (ZoneInfoNotFoundError, ValueError):
            dt = dt.replace(tzinfo=BUDAPEST)
    else:
        dt = dt.replace(tzinfo=BUDAPEST)          # "lebegő" idő: helyi időnek vesszük
    return dt.astimezone(BUDAPEST).date()


def parse_events(text: str) -> list[dict]:
    """VEVENT-ek: {'uid', 'summary', 'start', 'end'}. Más mezőt (DESCRIPTION stb.) nem olvasunk ki."""
    if "BEGIN:VCALENDAR" not in text.upper():
        raise ValueError("nem iCal válasz")
    out, cur = [], None
    for line in unfold(text):
        name, params, value = _split(line)
        if name == "BEGIN" and value.strip().upper() == "VEVENT":
            cur = {"uid": "", "summary": "", "start": None, "end": None, "date_only": False}
        elif name == "END" and value.strip().upper() == "VEVENT":
            if cur and cur["start"]:
                if cur["end"] is None or cur["end"] <= cur["start"]:
                    cur["end"] = cur["start"] + timedelta(days=1)
                cur.pop("date_only", None)
                out.append(cur)
            cur = None
        elif cur is None:
            continue
        elif name == "UID":
            cur["uid"] = value.strip()
        elif name == "SUMMARY":
            cur["summary"] = value.strip()
        elif name == "DTSTART":
            cur["start"] = parse_day(params, value)
        elif name == "DTEND":
            cur["end"] = parse_day(params, value)
    return out


def kind_of(source: str, summary: str) -> str:
    s = (summary or "").lower()
    if source == "booking":
        return "reservation"
    if any(w in s for w in BLOCKED_WORDS):
        return "blocked"
    if any(w in s for w in RESERVED_WORDS):
        return "reservation"
    return "blocked"                                  # ismeretlen: "foglalt vagy lezárt"


def row_id(source: str, ev: dict) -> str:
    key = ev["uid"] or f"nouid:{ev['start']}:{ev['end']}:{ev.get('summary', '')}"
    return hashlib.sha256(f"{source}:{key}".encode()).hexdigest()


def rows_from(source: str, text: str, now: datetime) -> list[dict]:
    today = now.astimezone(BUDAPEST).date()
    lo, hi = today - timedelta(days=PAST_DAYS), today + timedelta(days=FUTURE_DAYS)
    stamp = now.astimezone(timezone.utc).isoformat(timespec="seconds")
    rows: dict[str, dict] = {}
    for ev in parse_events(text):
        if ev["end"] < lo or ev["start"] > hi:
            continue
        rid = row_id(source, ev)
        rows[rid] = {"id": rid, "source": source, "kind": kind_of(source, ev["summary"]),
                     "start_date": ev["start"].isoformat(), "end_date": ev["end"].isoformat(), "seen_at": stamp}
    return list(rows.values())


# ---- foglaltsági modell (esti levél, riasztások; a térkép bkModel-je ugyanígy gondolkodik) ----------
def night_of(rows: list[dict], d: date) -> dict | None:
    """A d éjszakáját lefedő esemény (Airbnb-foglalás előnyben a zárt nap előtt), vagy None (foglalható)."""
    k = d.isoformat()
    hit = [r for r in rows if r["start_date"] <= k < r["end_date"]]
    return next((r for r in hit if r["kind"] == "reservation"), hit[0] if hit else None)


def closed_until(rows: list[dict], d: date, limit: int = 400) -> date | None:
    """Ha a d éjszakája nem foglalható, az első foglalható nap utána (a zárt szakasz vége); különben None.
    Az egymás utáni események (Airbnb és Booking vegyesen) egy szakasznak számítanak."""
    if night_of(rows, d) is None:
        return None
    x = d
    for _ in range(limit):
        x += timedelta(days=1)
        if night_of(rows, x) is None:
            return x
    return None


VACANT_HORIZON = timedelta(hours=24)    # ennyivel az érkezés előtt a riasztások újra a vendégnek szólnak
ARRIVE_H, LEAVE_H = 15, 11              # érkezés 15:00; távozás hivatalosan 10:00, a vendégek gyakran 11 körül


def vacant(rows: list[dict], now: datetime, fresh: bool, tz) -> bool:
    """Üres lakás a riasztásokhoz (a tulaj kérése, 2026.12.13): mindkét naptár friss, ma éjjelre nincs
    esemény, ma délelőtt nem távozik senki, és a következő érkezés 24 órán túl van. Régi naptárnál
    mindig hamis (VÉDŐSZABÁLY: amit nem látunk, az nem üres)."""
    if not fresh:
        return False
    loc = now.astimezone(tz)
    today = loc.date()
    if night_of(rows, today) is not None:
        return False
    if loc.hour < LEAVE_H and night_of(rows, today - timedelta(days=1)) is not None:
        return False
    starts = sorted(r["start_date"] for r in rows if r["start_date"] > today.isoformat())
    if starts:
        d = date.fromisoformat(starts[0])
        arrive = datetime(d.year, d.month, d.day, ARRIVE_H, tzinfo=tz)
        if arrive - now < VACANT_HORIZON:
            return False
    return True


def mark_synced(sb, source: str, now: datetime) -> None:
    """A naptár sikeres olvasásának ideje (021_calendar_sync.sql); ha a tábla nincs, csendben kimarad."""
    try:
        sb.upsert("calendar_sync", [{"source": source, "synced_at": now.astimezone(timezone.utc).isoformat()}],
                  on_conflict="source")
    except SupabaseError:
        pass


def hist(sb, src: str, rows: list[dict], gone: list[str]) -> None:
    """Foglalás-előzmény (026, a tulaj kérése 2026.12.20): a lemondott foglalás 'lemondva' jellel megmarad, minden
    látott esemény felíródik. A supabase/functions/collect megfelelője; régi sémán csendben kimarad."""
    try:
        if gone:
            sb.rpc("booking_hist_gone", {"p_source": src, "p_ids": gone})
        if rows:
            sb.rpc("booking_hist_sync", {"p_rows": rows})
    except SupabaseError:
        pass


def keep_start(rows: list[dict], old: list[dict], today: str) -> list[dict]:
    """A naptár gyökérjavítása (2026.12.19): a Booking-export a már eltelt éjszakákat elhagyja, ezért egy megkezdett
    foglalás érkezési napja előre csúszna ("ma érkezik", pedig bent van). Ugyanannak a foglalásnak (forrás +
    távozás napja) a korábban látott, ma vagy korábban kezdődött érkezése marad. A supabase/functions/collect
    keepStart-jával azonos."""
    out = []
    for r in rows:
        cand = sorted(o["start_date"] for o in old
                      if o.get("source", r.get("source")) == r.get("source") and o["end_date"] == r["end_date"]
                      and o["start_date"] < r["start_date"] and o["start_date"] <= today)
        out.append(dict(r, start_date=cand[0]) if cand else r)
    return out


def calendars_fresh(sb, now: datetime) -> bool:
    """Igaz, ha az Airbnb- ÉS a Booking-naptárt is 3 órán belül sikeresen olvastuk (a tulaj döntése, 2026.11.30:
    ilyenkor a mindkettőben szabad éjszaka "valószínűleg üres"). Hiányzó tábla vagy hiba: hamis (védőszabály)."""
    try:
        rows = sb.select("calendar_sync", "source,synced_at")
    except SupabaseError:
        return False
    got = {}
    for r in rows or []:
        try:
            got[r["source"]] = parse_ts(r["synced_at"])
        except (KeyError, TypeError, ValueError):
            continue
    return all(src in got and timedelta(0) <= now - got[src] < SYNC_FRESH for src in ("airbnb", "booking"))


def parse_ts(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def _missing(res: dict) -> dict:
    res["note"] = f"Foglalások: kihagyva, hiányzik a bookings tábla (futtasd a {MIGRATION}-t)."
    return res


def collect_bookings(sb: SupabaseRest, now: datetime | None = None, fetcher=None, environ=None) -> dict:
    """Visszaad: {'reservations', 'blocked', 'deleted', 'sources', 'note', 'error'}.
    fetcher(url) -> iCal szöveg (tesztekhez cserélhető)."""
    now = now or datetime.now(timezone.utc)
    environ = os.environ if environ is None else environ
    res = {"reservations": 0, "blocked": 0, "deleted": 0, "sources": 0, "note": "", "error": False}
    urls = [(src, (environ.get(var) or "").strip()) for src, var in SOURCES]
    urls = [(src, u) for src, u in urls if u]
    if not urls:
        res["note"] = "Foglalások: nincs beállítva AIRBNB_ICAL_URL."
        return res
    try:
        last = sb.select("bookings", "seen_at", order="seen_at.desc", limit="1")
    except SupabaseError as e:
        if e.code in MISSING_TABLE:
            return _missing(res)
        res["note"], res["error"] = f"Foglalások: HIBA ({e}).", True
        return res
    if last and last[0].get("seen_at") and now - parse_ts(last[0]["seen_at"]) < EVERY:
        res["note"] = "Foglalások: friss (óránként egyszer kérjük le)."
        return res

    today = now.astimezone(BUDAPEST).date().isoformat()
    problems = []
    for src, u in urls:
        try:
            rows = rows_from(src, (fetcher or fetch)(u), now)
        except Exception as e:      # hálózat, HTTP, nem iCal válasz: a következő futás újra próbálja
            problems.append(f"a {src} naptár most nem olvasható ({type(e).__name__}), a következő futás újra próbálja")
            continue
        try:
            old = sb.select("bookings", "id,start_date,end_date", source=f"eq.{src}", end_date=f"gte.{today}")
            rows = keep_start(rows, [dict(r, source=src) for r in old], today)
            sb.upsert("bookings", rows, on_conflict="id")
            keep = {r["id"] for r in rows}
            # a már megkezdett, még tartó foglalást nem töröljük (a Booking-export a kijelentkezés napján már nem
            # mutatja, pedig a vendég 10:00-ig bent van); a távozás napja után magától kiesik
            gone = sorted(r["id"] for r in old if r["id"] not in keep and not (r.get("start_date") and r["start_date"] <= today))
            if not rows and gone:
                # üres (de érvényes) naptár, miközben nálunk vannak jövőbeli foglalások: szinte biztosan a
                # szolgáltató hibája, nem az összes foglalás lemondása. Nem törlünk; a következő óra újra próbálja.
                problems.append(f"a {src} naptár üresen jött ({len(gone)} jövőbeli foglalás maradt), a következő futás újra próbálja")
                gone = []
            hist(sb, src, rows, gone)
            for i in range(0, len(gone), 50):
                sb.delete("bookings", source=f"eq.{src}", id=f"in.({','.join(gone[i:i + 50])})")
        except SupabaseError as e:
            if e.code in MISSING_TABLE:
                return _missing(res)
            res["note"], res["error"] = f"Foglalások: HIBA ({e}).", True
            return res
        if rows or not gone:                          # üres-gyanús válasz nem számít frissnek
            mark_synced(sb, src, now)
        res["sources"] += 1
        res["reservations"] += sum(1 for r in rows if r["kind"] == "reservation")
        res["blocked"] += sum(1 for r in rows if r["kind"] == "blocked")
        res["deleted"] += len(gone)
    if res["sources"]:
        res["note"] = (f"Foglalások: {res['reservations']} foglalás, {res['blocked']} lezárt időszak frissítve, "
                       f"{res['deleted']} lemondott vagy megszűnt törölve.")
    if problems:
        res["note"] = (res["note"] + " " if res["note"] else "Foglalások: ") + "; ".join(problems) + "."
    return res


# ---- ellenőrzés (Actions > "Foglaltság-ellenőrzés"): ma és holnap foglalható-e -------------------------
def check(sb: SupabaseRest, now: datetime | None = None, expect_closed_until: date | None = None) -> dict:
    """A naptárból: ma és holnap éjjel van-e vendég (nem foglalható), és mikortól foglalható újra.
    expect_closed_until: a tulaj állítása (pl. legkorábban 11.29.); visszaadja, egyezik-e."""
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(BUDAPEST).date()
    rows = sb.select("bookings", "source,kind,start_date,end_date", end_date=f"gte.{(today - timedelta(days=1)).isoformat()}",
                     order="start_date.asc", limit="200")
    a, b = night_of(rows, today), night_of(rows, today + timedelta(days=1))
    until = closed_until(rows, today)
    kind = lambda x: ("az Airbnb-naptárban szabad (Booking-vendég lehet)" if x is None
                      else "Airbnb-vendég" if x["kind"] == "reservation" else "zárt (Booking-vendég vagy karbantartás)")
    text = (f"Ma éjjel: {kind(a)}. Holnap éjjel: {kind(b)}."
            + (f" Az Airbnb-naptárban szabad ettől: {until:%Y.%m.%d}. (Booking-foglalás lehet, az exportban nem látszik.)" if until else "")
            + f" (A naptárban {len(rows)} jövőbeli vagy mai esemény.)")
    match = None
    if expect_closed_until is not None:
        match = bool(a and b and until and until >= expect_closed_until)
    # a részletes lista (csak a privát e-mailbe): a következő 60 nap eseményei, hogy összevethető legyen az Airbnb-naptárral
    horizon = (today + timedelta(days=60)).isoformat()
    events = [f"{r['start_date']} -> {r['end_date']}  {'Airbnb-foglalás' if r['kind'] == 'reservation' else 'zárt (Booking vagy karbantartás)'}"
              for r in rows if r["start_date"] <= horizon]
    # (a Bookingról szinkronizált éjszakák ebben a listában nem szerepelnek, csak az Airbnb-appban szürkék)
    return {"text": text, "match": match, "today": a is not None, "tomorrow": b is not None, "events": events}


def triple_check(sb: SupabaseRest, text: str, d0: date, d1: date, now: datetime | None = None) -> dict:
    """Három független ellenőrzés a [d0, d1) éjszakákra: (1) a friss iCal a mi feldolgozónkkal, (2) a nyers
    iCal szöveg feldolgozó nélkül (VEVENT-ek száma, a dátumsorok egyszerű kiolvasása), (3) a tárolt adatbázis."""
    import re
    now = now or datetime.now(timezone.utc)
    raw_n = text.upper().count("BEGIN:VEVENT")
    # (2) nyers: minden VEVENT-ből a DTSTART/DTEND első 8 számjegye, más logika nélkül
    raw = []
    for blk in re.split(r"BEGIN:VEVENT", text, flags=re.I)[1:]:
        a = re.search(r"DTSTART[^:\n]*:(\d{8})", blk)
        b = re.search(r"DTEND[^:\n]*:(\d{8})", blk)
        sm = re.search(r"SUMMARY[^:\n]*:([^\r\n]*)", blk)
        if a:
            st = datetime.strptime(a.group(1), "%Y%m%d").date()
            en = datetime.strptime(b.group(1), "%Y%m%d").date() if b else st + timedelta(days=1)
            raw.append({"start_date": st.isoformat(), "end_date": en.isoformat(),
                        "kind": kind_of("airbnb", sm.group(1) if sm else "")})
    parsed = [{"start_date": e["start"].isoformat(), "end_date": e["end"].isoformat(), "kind": kind_of("airbnb", e["summary"])}
              for e in parse_events(text)]
    stored = sb.select("bookings", "source,kind,start_date,end_date", end_date=f"gte.{d0.isoformat()}",
                       start_date=f"lt.{d1.isoformat()}", limit="500")
    nights, x = [], d0
    while x < d1:
        nights.append(x)
        x += timedelta(days=1)
    busy = {name: [n for n in nights if night_of(rows, n)] for name, rows in (("friss", parsed), ("nyers", raw), ("tárolt", stored))}
    overlap = lambda rows: [r for r in rows if r["start_date"] < d1.isoformat() and r["end_date"] > d0.isoformat()]
    agree = busy["friss"] == busy["nyers"] == busy["tárolt"]
    return {"raw_n": raw_n, "parsed_n": len(parsed), "nights": len(nights), "busy": busy, "agree": agree,
            "events": {k: overlap(v) for k, v in (("friss", parsed), ("nyers", raw), ("tárolt", stored))}}


if __name__ == "__main__" and len(__import__("sys").argv) > 1 and __import__("sys").argv[1] == "hist-backfill":
    # python -m f27.bookings hist-backfill: a már eltűnt régi foglalások pótlása az előzménybe (026), a titkosított
    # data/booking_backfill.json.enc-ből (az ajtónaplóból és a munkamenet-jegyzetekből visszaépítve). Újrafuttatható.
    import sys
    from pathlib import Path
    from .crypto import password_from_env, read_encrypted_json
    rows = read_encrypted_json(Path("data/booking_backfill.json.enc"), password_from_env()).get("rows", [])
    keys = sorted({k for r in rows for k in r})                 # PostgREST: minden sorban ugyanazok a kulcsok
    rows = [{k: r.get(k) for k in keys} for r in rows]
    sb = SupabaseRest.from_env()
    sb.upsert("booking_hist", rows, on_conflict="id")
    # meglévő (szinkronból jött) foglalás valódi érkezése, távozása; csak ha még üres
    n = 0
    for pt in read_encrypted_json(Path("data/booking_backfill.json.enc"), password_from_env()).get("patches", []):
        for f in ("arrived", "left"):
            if pt.get(f + "_at"):
                # force: a tulaj javítása (kézi), a becsültet is felülírja
                flt = {} if pt.get("force") else {f + "_at": "is.null"}
                n += len(sb.update("booking_hist", {f + "_at": pt[f + "_at"], f + "_src": "kezi" if pt.get("force") else "ajto"},
                                   source=f"eq.{pt['source']}", end_date=f"eq.{pt['end_date']}", status="eq.aktiv", **flt))
        extra = {k: pt[k] for k in ("category", "channel", "reason", "note") if pt.get(k)}
        if extra:                                     # a tulaj válasza (pl. egy zárt időszak valójában vendég)
            n += len(sb.update("booking_hist", extra, source=f"eq.{pt['source']}", end_date=f"eq.{pt['end_date']}",
                               start_date=f"eq.{pt['start_date']}", status="eq.aktiv", category="is.null"))
    vis = read_encrypted_json(Path("data/booking_backfill.json.enc"), password_from_env()).get("visits", [])
    if vis:                                           # a tulaj által ismert látogatások (ki volt: kézi)
        vk = sorted({k for v in vis for k in v})
        sb.upsert("presence_visits", [{k: v.get(k) for k in vk} for v in vis], on_conflict="start_at")
    print(f"Előzmény pótlása: {len(rows)} bejegyzés felírva, {n} érkezés/távozás pótolva, {len(vis)} látogatás.")    # publikus log: csak darabszám
    sys.exit(0)

if __name__ == "__main__" and len(__import__("sys").argv) > 1 and __import__("sys").argv[1] == "harmas":
    # python -m f27.bookings harmas ÉÉÉÉ-HH-NN ÉÉÉÉ-HH-NN   (az első és az utolsó utáni nap)
    import sys
    from .alerts import email_ready, send_email, send_ntfy
    d0, d1 = date.fromisoformat(sys.argv[2]), date.fromisoformat(sys.argv[3])
    r = triple_check(SupabaseRest.from_env(), fetch(os.environ["AIRBNB_ICAL_URL"].strip()), d0, d1)
    nb = {k: len(v) for k, v in r["busy"].items()}
    head = (f"{d0:%m.%d.}-{d1:%m.%d.} ({r['nights']} éjszaka), foglalt éjszaka: friss iCal {nb['friss']}, "
            f"nyers iCal {nb['nyers']}, tárolt {nb['tárolt']}. A három forrás {'EGYEZIK' if r['agree'] else 'NEM egyezik'}. "
            f"Az iCal-ben {r['raw_n']} esemény, ebből a feldolgozó {r['parsed_n']}-et olvasott ki.")
    lines = [head, ""]
    for k, evs in r["events"].items():
        lines.append(f"{k}: " + ("; ".join(f"{e['start_date']} -> {e['end_date']} ({e['kind']})" for e in evs) or "nincs esemény az időszakban"))
    body = "\n".join(lines)
    if (os.environ.get("NTFY_TOPIC") or "").strip():
        send_ntfy({"title": f"{SITE.tag} hármas ellenőrzés", "body": head, "priority": "high", "tags": "calendar"}, os.environ)
    if email_ready(os.environ):
        send_email({"subject": f"{SITE.tag} hármas ellenőrzés {d0:%m.%d.}-{d1:%m.%d.}", "email_body": body}, os.environ)
    # publikus log: csak egyezés és darabszám (melyik éjszaka foglalt, az nem)
    print(f"Hármas ellenőrzés: a három forrás {'egyezik' if r['agree'] else 'NEM egyezik'}; "
          f"nyers esemény {r['raw_n']}, feldolgozott {r['parsed_n']}; push és e-mail elküldve.")
    sys.exit(0)

if __name__ == "__main__":                         # python -m f27.bookings check [ÉÉÉÉ-HH-NN]
    import sys
    from .alerts import send_ntfy
    sb = SupabaseRest.from_env()
    exp = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else None
    r = check(sb, expect_closed_until=exp)
    from .alerts import email_ready, send_email
    sent = []
    if (os.environ.get("NTFY_TOPIC") or "").strip():
        send_ntfy({"title": f"{SITE.tag} foglaltság-ellenőrzés", "body": r["text"], "priority": "high", "tags": "calendar"}, os.environ)
        sent.append("push")
    if email_ready(os.environ):
        body = (r["text"] + "\n\nA naptárban (a következő 60 nap; érkezés napja -> távozás napja):\n"
                + ("\n".join("- " + e for e in r["events"]) or "- nincs esemény")
                + "\n\nA zárt szakaszon belül az egymás utáni Booking-foglalások egy eseménynek látszanak.")
        send_email({"subject": f"{SITE.tag} foglaltság-ellenőrzés", "email_body": body}, os.environ)
        sent.append("e-mail")
    sent = " és ".join(sent) + " elküldve" if sent else "nincs beállított csatorna"
    # a publikus logba csak ennyi: foglalási adat nem
    print(f"Foglaltság-ellenőrzés: {sent}." + ("" if r["match"] is None else
          f" A tulaj leírásával (ma és holnap zárt, foglalható legkorábban {exp:%m.%d}.) egyezik: {'igen' if r['match'] else 'NEM'}."))
