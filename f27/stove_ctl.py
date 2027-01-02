"""Kályha-szabályzó (F27), előrejelzéses, kézi indítású körökben (a tulaj kérése, 2026.12.11).

Egy futás = egy döntés, legfeljebb EGY kapcsolási művelet (a kályha 9. fejezet szerinti szabályaival):
  * BE: csak a Switch 1 (1 kW); a 2. és a 3. fokozatot távolról SOHA nem kapcsolja be;
  * KI: a BE álló fokozatokat egyenként (3, 2, 1), legalább 3,5 mp-re;
  * 3. fokozat le: ha a vendég kézzel 3 fokozatra tette, 3 óra múlva csak a Switch 3-at veszi le.

Mindent naplóz (data/stove_ctl.json.enc, titkosítva): hőfokok, trend, kint és előrejelzés, kályhatest,
fokozat, mért W, ablakok, foglalás, a döntés és az oka, a kézi beavatkozások és a vendég-preferenciák.
A publikus logba csak a döntés szava kerül.

A döntés (a tulajjal egyeztetve, 2026.12.11; a határok a naplóból finomodnak):
  * A kályha 4-6 óra késéssel fűt, ezért ELŐRE döntünk: a nagy szoba (2) várható hőfoka 3 óra múlva
    (most + trend, korlátozva) és a célsáv a döntés HATÁSÁNAK idejére (most + 5 óra):
    nappal 21-21,5 °C, éjjel (22-06) 20-20,5 °C (a tulaj, 2026.12.26), a vendég gesztusai szerint
    legfeljebb ±1 °C-kal eltolva. Ha van óránkénti előrejelzés (forecast), a termosztát abból dönt: BE, ha
    a kályha nélkül 3-5 óra múlva a sáv alá érne; KI, ha nélküle is a sávban marad, vagy túlmenne.
  * Szobaablak (8, 9, 10) 15 perce nyitva: KI, akkor is, ha a vendég kapcsolta be (legfeljebb kétszer egy
    szellőztetés alatt); a becsukás után 15 perccel újra dönt.
  * KI, ha a várható hőfok a sáv teteje + 0,3 fölött van és a kályhatest legalább 30 °C (van tartalék),
    vagy a szoba már most a sáv teteje + 0,8 fölött van.
  * BE (1 kW), ha a várható hőfok a sáv alja alatt van, vagy a kályhatest kiürült (<= 27 °C) és a
    szoba nincs a sáv teteje fölött.
  * Kímélés: KI után legalább 3 óra, BE után legalább 4 óra; 24 óra alatt legfeljebb 8 kapcsolási művelet.
  * Nyitott ablak mellett nem kapcsol BE (takarítás, szellőztetés).
  * Kézi beavatkozás (a tulaj döntése): ha a kapcsoló állása eltér attól, amit mi hagytunk, azt valaki
    kézzel állította; legalább 4 óráig nem nyúlunk hozzá, ugyanannál a vendégnél utána is csak akkor,
    ha a hőfok egyértelműen indokolja (KI-kapcsolás után: csak 20 °C alatt BE). A beavatkozás hőfokát
    vendégenként (foglalásonként) feljegyezzük: tanulunk.
  * Kemény határok (a tulaj, 2026.12.19), előre, a várható hőfok szerint (peak_at: a késés, a kályhatest
    tárolt hője, a 12 órás időjárás- és napsütés-előrejelzés): a vendég kézzel legfeljebb 23 °C-ig fűthet
    (utána fokozatonként annyit veszünk le, amennyi kell; ha újra bekapcsolja, 1 órát várunk, 23,5 °C fölött nem;
    melegebbet a gázkonvektor ad), a rendszer magától legfeljebb 22,5 °C-ig, és amíg vendég van bent, a nagy
    szoba nem mehet 20 °C alá (ha a következő ~3 órában alá menne, BE). A 4 órás türelmet, a kímélő
    várakozásokat és a napi 8-as korlátot felülírják (legfeljebb 12 kapcsolás / 24 óra).
  * Távozás előtti levezetés (wind-down): ha holnap vagy ma van kijelentkezés (10:00), a kályha
    lead_h(kint) órával előtte KI-megy, és onnan a kijelentkezésig nem kapcsol BE (csak 19,5 °C alatt).
  * Üres lakás (friss naptár, nincs bent vendég, és 12 órán belül nincs érkezés): KI (17 °C alatt BE).
    Előfűtés: kb. 12 órával az érkezés előtt (a tulaj, 2026.12.13), a 4 órás ellenőrzés miatt a
    következő körig hátralévő idő felével korábban is indulhat.
"""

from __future__ import annotations

import math
import os
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from .alerts import snapshot, temp_of, open_of, watts_of, last_report, parse_ts
from .bookings import BUDAPEST, calendars_fresh
from .crypto import password_from_env, read_encrypted_json, write_encrypted_json
from .supa import SupabaseRest
from .tuya import TuyaClient

OUT = Path("data/stove_ctl.json.enc")
GAP_S = 3.5
CHECKOUT_H, CHECKIN_H = 10, 15
PREHEAT_H = 12                 # előfűtés ennyi órával az érkezés előtt (a tulaj, 2026.12.13)
ARRIVAL_BAND = (20.5, 21.5)    # a vendéget ilyen nagy szobába fogadjuk (a tulaj, 2026.12.13)
EMPTY_FLOOR_C = 19.0           # üres lakásban a gáz kb. eddig tartja a nagy szobát (12.07-i kihűlés)
MIN_OFF_H, MIN_ON_H = 1.5, 4.0
MAX_ACTIONS_24H = 8
OVERRIDE_H = 4.0
STAGE3_H = 3.0
# Melegebbet kérő vendégnél (legalább +1 °C) az 1-es 7 és 23 óra között végig megy (a tulaj, 2026.12.28)
DAY_ON_PREF, DAY_ON_FROM, DAY_ON_TO = 1.0, 7, 23
WINDOWS = ("7", "8", "9", "10")
ROOM_WINDOWS = ("8", "9", "10")   # a konyhaablak (7) nem számít (a tulaj, 2026.12.26)
LOG_KEEP = 2000
CHECK_GAP_H = 4.0                # a munkamenet ellenőrzései kb. 4 óránként futnak
# Éjszakai szünet (a tulaj, 2026.12.18): a feltöltött kályha (a 3-as hőmérő legalább PAUSE_T3) órákig ad
# meleget, a hatás 3-5 óra késéssel jön. Az esti körben (21-01 óra) KI, ha a nagy szoba már legalább a
# szünet alsó határán van; a hajnali kör a reggeli (nappali) sávhoz méri, és visszakapcsol, ha kell.
PAUSE_HOURS = (22, 23, 0)        # ekkor kezdődhet a szünet (helyi óra; félórás és 4 órás ütemnél is)
PAUSE_RESUME_H = 2.5             # a szünet legalább 02:30-ig tart (előbb csak az alsó határ előrejelzése kapcsol vissza)
PAUSE_T3 = 29.0                  # a kályhatest legalább ennyi: van tárolt hő
PAUSE_MIN_C = 20.5               # a nagy szoba legalább ennyi (fagyos éjszakán +0,5)
PAUSE_NO_BELOW = -5.0            # ennél hidegebb előrejelzésnél nincs szünet
CHARGED_T3 = 31.0                # nappal: feltöltött kályha és emelkedő szoba esetén már a sáv teteje előtt KI
FROST_C = 16.0                   # üres lakásban ez alatt temperál (a tulaj, 2026.12.18; korábban 17)
# Gázkonvektor felismerése (a tulaj ötlete, 2026.12.18): a konvektornak nincs mérője, de a fölötte lévő polcon
# (12-es hőmérő, kb. 2,4 m) a feltekert gáz gyorsan látszik, a kis szoba hőmérője (1-es, 1,2 m, messzebb) lassan.
# Minta (12.13 15:00, 4-esre vétel): a polc 1 óra alatt +1,1 °C, a kis szoba 0, a kettő különbsége 0,3 -> 1,6.
GAS_RISE = 0.8                   # a polc legalább ennyit emelkedett az utolsó 4 órában...
GAS_GAP_RISE = 0.6               # ...és közben a polc - kis szoba különbség is ennyivel nőtt
GAS_GAP_OVER = 1.0               # vagy a különbség ennyivel a 24 órás alapszint fölött
GAS_SUN_W = 150.0                # erős napsütésnél (W/m²) a polc magától is melegszik: szigorúbb küszöb
GAS_HOLD_H = 12.0                # a felismert "gáz feljebb" állapot legfeljebb ennyi óráig él, ha nem erősítik meg

# Határok a nagy szobára (a tulaj, 2026.12.19), előre, a várható hőfok szerint; minden várakozást felülírnak:
#  * a vendég kézi fűtése legfeljebb 23 °C (plafon; 2026.12.26-ig 23,5; melegebbet a gázkonvektor ad);
#  * a rendszer saját fűtése legfeljebb 22,5 °C (felső határ);
#  * amíg vendég van bent, legalább 20 °C (alsó határ).
CAP_C = 23.0
CAP_HARD_C = 23.5                # ide-oda védelem alatt is: ennél melegebben azonnal KI
OWN_MAX_C = 22.5
LOW_C = 20.0
HARD_MAX_24H = 12                # a határok miatti kapcsolással együtt legfeljebb ennyi / 24 óra
OWNER_MODES = ("be2", "le1", "le2", "ures")   # a tulaj kérései: a napi 4-be nem, a 6-ba igen (2026.12.26)


def auto_count(modes) -> int:
    """Hány kapcsolás volt a termosztáté (a tulaj kézi módjai nélkül)."""
    return sum(1 for m in modes if m not in OWNER_MODES)


CAP_REARM_H = 1.0                # ha a vendég a plafon után újra bekapcsolja: 1 órát vár
CAP_LAG_H, CAP_TRANSIT_H = 4.0, 1.5
CAP_TAG = "23 °C-os plafon"
HI_TAG = "saját felső határ"
LO_TAG = "20 °C-os alsó határ"
WIN_TAG = "nyitott ablak"
WIN_OPEN_H, WIN_BACK_H = 0.25, 0.25   # 15 perc nyitva: KI; 15 perccel a becsukás után dönt újra
WIN_MAX_OFFS = 2                      # egy szellőztetés alatt legfeljebb kétszer kapcsoljuk le


def own_max(pref: float = 0.0, t: datetime | None = None) -> float:
    """A rendszer saját felső határa: 22,5 °C, melegebbet kérő vendégnél a nappali sáv teteje + 0,3, legfeljebb a plafon."""
    return min(cap_c(t, pref), max(OWN_MAX_C, 21.8 + pref + (0.5 if warm_stay(t, pref) else 0.0)))


def warm_fresh(ctx: dict) -> bool:
    """4 órán belül feltekerte-e a vendég a kályhát (és azóta nem kapcsolta ki teljesen)."""
    w = ctx.get("warm_at")
    return bool(ctx.get("guest_key")) and w is not None and 0 <= (ctx["now"] - w).total_seconds() / 3600 < OVERRIDE_H


def day_on(ctx: dict) -> bool:
    """Nappal végig BE: a vendég legalább kétszer jelezte, hogy fázik (az eltolás legalább +1)."""
    return bool(ctx.get("guest_key")) and (ctx.get("pref") or 0.0) >= DAY_ON_PREF \
        and DAY_ON_FROM <= ctx["now"].astimezone(BUDAPEST).hour < DAY_ON_TO


def warm_at(gs: list[dict], mine: list[float] = ()) -> float | None:
    """A vendég utolsó „fázom” jele (ezredmásodperc), a Deno-változat gesztusaiból (state.pref.g)."""
    at = None
    for g in gs:
        if g.get("kind") == "air" or g.get("pre") or any(abs(m - g["at"]) <= 2 * 3600000 for m in mine):
            continue
        if g["kind"] == "on":
            at = g["at"]
        elif not g.get("stage"):
            at = None
    return at


# a 12.29-01.05-ös vendégnek szóló emelés (a tulaj, 2027.01.02., magától lejár; a Deno WARM_STAY párja): legalább +1-et kérő
# vendégnél a sáv éjjel-nappal fél fokkal feljebb (+1,5-nél nappal 23-23,5, éjjel 22-22,5 °C), a plafon 23,5 °C
WARM_STAY = (datetime(2027, 1, 2, 7, 0, tzinfo=timezone.utc), datetime(2027, 1, 5, 9, 0, tzinfo=timezone.utc))


def warm_stay(t: datetime | None, pref: float = 0.0) -> bool:
    return t is not None and pref >= 1 and WARM_STAY[0] <= t < WARM_STAY[1]


def cap_c(t: datetime | None, pref: float = 0.0) -> float:
    """A vendég kézi fűtésének plafonja az adott időpontban."""
    return CAP_C + (0.5 if warm_stay(t, pref) else 0.0)


def band(t: datetime, pref: float = 0.0) -> tuple[float, float]:
    """Célsáv az adott időpontra (a tulaj, 2026.12.26): nappal 21-21,5, éjjel (22-06) 20-20,5 °C, a vendég
    gesztusaiból számolt eltolással (prefOf a Deno-változatban; csak ott gyűlnek a gesztusok)."""
    h = t.astimezone(BUDAPEST).hour
    night = h >= 22 or h < 6
    up = warm_stay(t, pref)
    lo = max(20.0, min(23.0 if up else 22.5, (20.0 if night else 21.0) + (0.5 if up else 0.0) + pref))
    return lo, lo + 0.5


def win_state(rows: list[tuple[str, datetime, bool | None]], now: datetime) -> tuple[datetime | None, datetime | None]:
    """Szobaablakok a naplóból: (mióta van nyitva a legrégebbi, az utolsó becsukás). A Deno winState párja."""
    since = closed = None
    for p in ROOM_WINDOWS:
        o = None
        for _, t, op in sorted((r for r in rows if r[0] == p and r[2] is not None and r[1] <= now + timedelta(minutes=1)), key=lambda r: r[1]):
            if op:
                o = o or t
            elif o is not None:
                closed, o = max(closed or t, t), None
        if o is not None:
            since = min(since or o, o)
    return since, closed


# levezetés az utolsó estén és a kijelentkezés utáni KI (a tulaj, 2027.01.02.; a Deno EVE_* és LEFT_* párja)
EVE_FROM_H, EVE_C7, EVE_C10, EVE_BACK, EVE_ON_H = 12, 21.0, 20.5, 0.2, 2
LEFT_H, LEFT_ON_H = 24, 1
WIND_LOW = 0.2
LAST_ON_H = 3                    # a kijelentkezés előtti utolsó 3 órában már nem kapcsol BE (3-5 óra múlva hat)
LEFT_TAG = "kijelentkezés után"


def lead_h(t_out: float | None) -> float:
    """Hány órával a kijelentkezés előtt menjen KI a kályha (wind-down). Enyhe időben korábban, hidegben
    később, mert a lakás gyorsabban hűl. Első közelítés (2026.12.11): 6 + 0,25 * kint, 5 és 9 óra között."""
    t = 3.0 if t_out is None else t_out
    return max(5.0, min(9.0, 6.0 + 0.25 * t))


def _median(xs: list[float]) -> float | None:
    xs = sorted(xs)
    return None if not xs else (xs[len(xs) // 2] if len(xs) % 2 else (xs[len(xs) // 2 - 1] + xs[len(xs) // 2]) / 2)


def at_or_before(pts: list[tuple[datetime, float]], t: datetime) -> float | None:
    """A t időpontban érvényes érték (a hőmérő csak változáskor jelent: az utolsó korábbi sor)."""
    v = None
    for ts, x in pts:
        if ts <= t:
            v = x
        else:
            break
    return v


def gas_signal(h12: list[tuple[datetime, float]], h1: list[tuple[datetime, float]], now: datetime,
               radiation: float | None = None, hours: float = 4.0) -> dict:
    """A gázkonvektor feltekerésének jele a polci (12) és a kis szobai (1) hőmérőből.
    Visszaad: boost (bool), rise (a polc emelkedése az ablak minimumától), gap (polc - kis szoba most),
    gap_rise (a különbség növekedése a minimum óta), base (a különbség 24 órás mediánja, az ablak előtt)."""
    h12, h1 = sorted(h12), sorted(h1)
    if not h12 or not h1:
        return {"boost": False, "why": "nincs adat"}
    t12, t1 = h12[-1][1], h1[-1][1]
    start = now - timedelta(hours=hours)
    win = [(t, v) for t, v in h12 if t >= start]
    before = at_or_before(h12, start)
    if before is not None:
        win.insert(0, (start, before))
    if not win:
        return {"boost": False, "why": "nincs friss polc-adat"}
    tmin, vmin = min(win, key=lambda x: x[1])
    rise = t12 - vmin
    g0 = None if at_or_before(h1, tmin) is None else vmin - at_or_before(h1, tmin)
    gap = t12 - t1
    gap_rise = None if g0 is None else gap - g0
    gaps = []
    for t, v in h12:
        if now - timedelta(hours=28) <= t < start:
            o1 = at_or_before(h1, t)
            if o1 is not None:
                gaps.append(v - o1)
    base = _median(gaps)
    k = 1.5 if radiation is not None and radiation >= GAS_SUN_W else 1.0
    jump = rise >= GAS_RISE * k and gap_rise is not None and gap_rise >= GAS_GAP_RISE * k
    high = base is not None and gap >= base + GAS_GAP_OVER * k
    return {"boost": bool(jump or high), "rise": round(rise, 2), "gap": round(gap, 2),
            "gap_rise": None if gap_rise is None else round(gap_rise, 2),
            "base": None if base is None else round(base, 2), "sun": radiation,
            "why": "ugrás" if jump else "magas különbség" if high else "nincs jel"}


def trend(points: list[tuple[datetime, float]], now: datetime, hours: float = 3.0) -> float | None:
    """°C/óra a legkisebb négyzetekkel az utolsó `hours` órából (legalább 2 pont, legalább 1 óra átfogás)."""
    pts = [(t, v) for t, v in points if now - t <= timedelta(hours=hours) and v is not None]
    if len(pts) < 2 or (pts[-1][0] - pts[0][0]) < timedelta(minutes=60):
        return None
    xs = [(t - pts[0][0]).total_seconds() / 3600 for t, _ in pts]
    ys = [v for _, v in pts]
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    den = sum((x - mx) ** 2 for x in xs)
    return None if den == 0 else sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / den


def series(hist: list[tuple[datetime, float]], anchor: float | None, now: datetime,
           t2: float | None, hours: float = 3.0) -> list[tuple[datetime, float]]:
    """Mérési pontok a trendhez. A hőmérő csak változáskor jelent, ezért egy nyugodt órában alig van
    sor: az ablak elejére a korábbi utolsó érték kerül (azóta az volt), a végére a mostani érték."""
    pts = sorted(hist)
    start = now - timedelta(hours=hours)
    if anchor is not None and (not pts or pts[0][0] > start):
        pts.insert(0, (start, anchor))
    if t2 is not None and (not pts or now - pts[-1][0] > timedelta(minutes=1)):
        pts.append((now, t2))
    return pts


def keep_started(rows: list[dict], known: dict, today: str, seen: dict | None = None) -> list[dict]:
    """A kijelentkezés napján a Booking-export már egyáltalán nem mutatja a foglalást (nincs benne
    éjszaka). A már megkezdett, megjegyzett foglalást ezért a távozás napjáig bent tartjuk. Csak a
    megkezdettet: a még meg nem kezdett, lemondott foglalás nem jön vissza."""
    have = {f"{r.get('source')}:{r['end_date']}" for r in rows}
    out = list(rows)
    for k, start in known.items():
        src, end = k.rsplit(":", 1)
        # csak ha az érkezés napján vagy utána még a naptárban volt (az érkezés előtt eltűnt nem jön vissza)
        if seen is not None and not (seen.get(k) and seen[k] >= start):
            continue
        if k not in have and start < today <= end:
            out.append({"source": src, "kind": "kept", "start_date": start, "end_date": end})
    return out


def merge_stays(rows: list[dict], known: dict, seen: dict | None = None, today: str | None = None) -> list[dict]:
    """A Booking-export a már letöltött éjszakákat elhagyja (az érkezés napja előre csúszik). A forrás és a
    távozás napja szerint a valaha látott legkorábbi érkezést tartjuk meg, így a bent lévő vendég azonos marad."""
    out = []
    for r in rows:
        k = f"{r.get('source')}:{r['end_date']}"
        if seen is not None and today:
            seen[k] = today
        first = known.get(k)
        # csak az eltelt éjszakák miatti csúszás (az új érkezés legfeljebb ma); a jövőbe csúszott érkezés érvényes
        if first and first < r["start_date"] and (not today or r["start_date"] <= today):
            r = dict(r, start_date=first)
        else:
            known[k] = r["start_date"]
        out.append(r)
    return out


def stay_info(rows: list[dict], now: datetime) -> dict:
    """Bent lévő foglalás, kijelentkezés és következő érkezés (budapesti 10:00 / 15:00)."""
    def at(d: str, h: int) -> datetime:
        x = date.fromisoformat(d)
        return datetime(x.year, x.month, x.day, h, tzinfo=BUDAPEST)
    cur, nxt = None, None
    for r in sorted(rows, key=lambda r: r["start_date"]):
        a, b = at(r["start_date"], CHECKIN_H), at(r["end_date"], CHECKOUT_H)
        if a - timedelta(hours=5) <= now < b:
            cur = cur or r
        elif a > now and (nxt is None or a < at(nxt["start_date"], CHECKIN_H)):
            nxt = r
    out = {"guest_key": None, "checkout": None, "next_arrival": None}
    if cur:
        out["guest_key"] = f"{cur.get('source')}:{cur['start_date']}:{cur['end_date']}"
        out["checkout"] = at(cur["end_date"], CHECKOUT_H)
        if at(cur["start_date"], CHECKIN_H) > now:          # 5 órán belül érkezik, még nincs bent
            out["arrival"] = at(cur["start_date"], CHECKIN_H)
    if nxt:
        out["next_arrival"] = at(nxt["start_date"], CHECKIN_H)
    gone = [t for t in (at(r["end_date"], CHECKOUT_H) for r in rows) if timedelta(0) <= now - t < timedelta(hours=LEFT_H)]
    if not cur and gone:
        out["left"] = max(gone)
    return out


def _clamp(x: float, a: float, b: float) -> float:
    return max(a, min(b, x))


def manual_from(stage, mine, seen, ov):
    """Kézi kapcsolás-e, az utoljára LÁTOTT álláshoz mérve (a Deno `manualFrom` párja): a kiinduló fokozat vagy None."""
    if mine is None:
        return None
    if seen is not None:
        return seen if stage != seen else None
    return mine if stage != mine and ov != stage else None


# a tulaj napi időzítője (Smart Life: „Switch 3: OFF”), budapesti idő; a Deno-változattal azonos
TIMERS_3 = ((4, 0), (8, 0), (12, 0), (16, 0), (20, 0), (22, 0), (23, 59))


def next_timer(now: datetime) -> datetime:
    """Mikor kapcsolja le legközelebb az időzítő a 3. fokozatot."""
    day = now.astimezone(BUDAPEST).date()
    ts = [datetime(d.year, d.month, d.day, h, m, tzinfo=BUDAPEST).astimezone(timezone.utc)
          for d in (day, day + timedelta(days=1)) for h, m in TIMERS_3]
    return min(t for t in ts if t > now)


def peak_at(ctx: dict, k: int) -> float:
    """A nagy szoba várható csúcsa a következő órákban, ha a kályha k fokozaton marad (k = 0: most KI).
    Tagok: a már úton lévő hő (a trendből, lekapcsolva is megjön), a k fokozat további hatása a késés idejére,
    a kályhatest tárolt hője, a következő 12 óra időjárása a mostanihoz képest, és a várható napsütés (a lakás
    a tető alatt van). Első, óvatos együtthatók; a naplóból finomodnak. A Deno-változattal azonos."""
    t2, stage = ctx["t2"], ctx.get("stage") or 0
    # 2026.12.26: ha van előrejelzés, abból (a legmelegebb a következő 6 órában); a régi becslés csak tartalék
    if k == 3 and ctx.get("fc"):
        # 2026.12.29 (a tulaj): a 3-ast a következő időzítő (TIMERS_3) úgyis lekapcsolja, onnan 2-esen megy tovább.
        # A modell lineáris: 2-es + a 3. fokozat addigi többletének hatása
        two, three = ctx["fc"]["two"], ctx["fc"]["three"]
        d = [0.0] + [b - a for a, b in zip(two, three)]
        r = (next_timer(ctx["now"]) - ctx["now"]).total_seconds() / 3600

        def d_at(x: float) -> float:
            if x <= 0:
                return 0.0
            i = math.floor(x)
            return d[i] + (x - i) * ((d[i + 1] if i + 1 < len(d) else d[i]) - d[i])
        return max([t2] + [x + d[i + 1] - d_at(i + 1 - r) for i, x in enumerate(two[:FLOOR_H])])
    xs = (ctx.get("fc") or {}).get(("off", "one", "two", "three")[min(3, k)])
    if xs:
        return max(t2, max(xs[:FLOOR_H]) + (PEAK_MARGIN if k == 1 else 0.0))
    up = _clamp(ctx.get("tr2") or 0.0, 0.0, 0.6)
    share = _clamp(k / stage, 0.0, 1.0) if stage > 0 else 0.0
    transit = up * CAP_TRANSIT_H
    keep = up * (CAP_LAG_H - CAP_TRANSIT_H + ctx.get("check_gap_h", 0.5)) * share
    t3 = ctx.get("t3")
    stored = 0.0 if t3 is None else min(0.4, max(0.0, t3 - 29) * 0.05) * (1.0 if up > 0.05 else 0.3)
    tn, tm = ctx.get("t_out_now"), ctx.get("t_out_mean12")
    wx = _clamp((tm - tn) * 0.05, -0.3, 0.3) if tn is not None and tm is not None else 0.0
    sun = min(0.5, max(0.0, ctx["sun12"]) * 0.25) if ctx.get("sun12") is not None else 0.0
    return t2 + transit + keep + stored + wx + sun


# 2026.12.20 (a tulaj): a jelenlét-jel egyelőre NEM teheti „lakottá” a lakást (takarító, tulaj, ajtózörgés is jelet ad);
# csak a naptár dönt. A Deno-változat PRESENCE_OCCUPIES-ével azonos.
PRESENCE_OCCUPIES = False


def presence_recent_of(pt: datetime | None, rows: list[dict], now: datetime, enabled: bool = PRESENCE_OCCUPIES) -> bool:
    """A jelenlét-jel csak akkor számít, ha 24 órán belül nem volt kijelentkezés (a távozó vendég és a takarító ne
    tartsa „lakottnak” az üres lakást; 2026.12.20). A Deno-változattal azonos."""
    if not enabled or pt is None or now - pt > timedelta(hours=8):
        return False
    cos = [datetime.fromisoformat(r["end_date"]).replace(hour=CHECKOUT_H, tzinfo=BUDAPEST) for r in rows if r.get("end_date")]
    cos = [c for c in cos if c <= now]
    return not (cos and now - max(cos) < timedelta(hours=24))


# Előrejelzés a nagy szobára (a tulaj, 2026.12.26: „ne várjuk meg az esés tényét”); a Deno-változattal azonos,
# az együtthatók illesztése és visszamérése: tools/stove_fit.py.
FM = {"kS": 0.0966, "cS": 0.7199, "loss": 0.1301, "k12": 0.1185, "kO": 0.0122, "sun": 0.05, "win": 0.1248,
      "c": -0.0805, "cy": 0.1023, "mix": 0.9531, "rr": 0.9622, "r1": 0.3619}
FC_H = 12
FLOOR_H = 6                      # ennyi órán belül nem mehet a határ alá (a kályha 3-6 óra alatt hat)
PEAK_MARGIN = 0.2                # a várható csúcs ráhagyása 1-es fokozaton
FLOOR_ON, FLOOR_OFF = 0.1, 0.3   # ráhagyás: visszakapcsoláshoz 20,1; lekapcsoláshoz 20,3 °C kell


def forecast(hist: list[dict], fut: list[tuple[float, float, float]], now: float, watts: float) -> dict | None:
    """hist: {t (mp), w, t1, t2, to, win} időrendben, az utolsó a mostani; fut: (mp, °C, W/m²) óránként.
    Vissza: a nagy szoba hőfoka 1..12 óra múlva: off (KI), one (1-es fokozat), now (a mostani teljesítmény)."""
    rows = [r for r in hist if r["t"] <= now + 1]
    if len(rows) < 2 or not fut:
        return None
    n = min(48, int((now - rows[0]["t"]) // 3600))
    if n < 12:
        return None

    def at(k: str, ts: float) -> float | None:
        v = None
        for r in rows:
            if r["t"] > ts + 1 and v is not None:
                break
            if r.get(k) is not None:
                v = r[k]
        return v
    t1, t2, to, p, wn = {}, {}, {}, {}, {}
    last_p = 0.0
    for j in range(n, -1, -1):
        ts = now - j * 3600
        a, b, o = at("t1", ts), at("t2", ts), at("to", ts)
        if a is None or b is None or o is None:
            return None
        t1[j], t2[j], to[j] = a, b, o
        in_h = [r for r in rows if ts - 60 < r["t"] <= ts + 3600]
        ws = [r["w"] for r in in_h if r.get("w") is not None]
        if ws:
            last_p = sum(ws) / len(ws) / 1000
        p[j] = last_p
        wn[j] = sum(1 for r in in_h if r.get("win")) / len(in_h) if in_h else 0.0
    m = FM
    s = {n: t2[n] + min(4.0, p[n] * m["cS"] / m["loss"])}
    for j in range(n, 0, -1):
        s[j - 1] = s[j] + m["cS"] * p[j] - m["loss"] * (s[j] - t2[j])

    def flux(sb: float, a1: float, o: float, rad: float, w: float, y: float) -> float:
        return m["kS"] * (sb - y) + m["k12"] * (a1 - y) + m["kO"] * (o - y) + m["sun"] * rad / 1000 \
            - m["win"] * w + m["c"] - m["cy"] * (y - 20)
    md = sum(flux(s[j], t1[j], to[j], 0, wn[j], t2[j]) for j in (1, 2, 3)) / 3
    rest0 = m["mix"] * _clamp(_clamp((t2[0] - t2[3]) / 3, -0.6, 0.8) - md, -0.4, 0.4)
    d1 = _clamp((t1[0] - t1[3]) / 3, -0.5, 0.8)

    def sim(kw: float) -> list[float]:
        sb, y, a1, out = s[0], t2[0], t1[0], []
        for h in range(FC_H):
            _, o, rad = min(fut, key=lambda f: abs(f[0] - now - h * 3600))
            y2 = y + flux(sb, a1, o, rad, 0, y) + rest0 * m["rr"] ** h
            sb = sb + m["cS"] * kw - m["loss"] * (sb - y)
            a1 += d1 * m["r1"] ** (h + 1)
            y = y2
            out.append(round(y, 2))
        return out
    return {"off": sim(0.0), "one": sim(1.04), "two": sim(2.08), "three": sim(3.12), "now": sim(max(0.0, watts) / 1000)}


def min_in(xs: list[float], n: float = FLOOR_H) -> float:
    return min(xs[:max(1, min(len(xs), math.ceil(n)))])


def decide(ctx: dict) -> tuple[str, str]:
    """A döntés: a szabályok (_rules), és vendégnél egy utolsó ellenőrzés: a kályhát nem kapcsoljuk KI, ha az
    előrejelzés (ctx["fc"]) szerint a nagy szoba emiatt 20 °C alá hűlne."""
    act, why = _rules(ctx)
    fc = ctx.get("fc")
    if act in ("off", "pause") and not fc and day_on(ctx) and not why.startswith((CAP_TAG, HI_TAG, WIN_TAG, "levezetés")):
        return "none", "BE marad: a vendég melegebbet kér, nappal az 1-es végig megy"
    if act not in ("off", "pause") or not fc or ctx.get("t2") is None \
            or not (ctx.get("guest_key") or ctx.get("presence_recent")) or why.startswith((CAP_TAG, HI_TAG, WIN_TAG)):
        return act, why
    co, now = ctx.get("checkout"), ctx["now"]
    left = (co - now).total_seconds() / 3600 if co and now < co else 99
    if warm_fresh(ctx) and not why.startswith("levezetés"):
        return "none", f"BE marad: a vendég {(now - ctx['warm_at']).total_seconds() / 3600:.1f} órája jelezte, hogy fázik (most {ctx['t2']:.1f} °C)"
    if day_on(ctx) and not why.startswith("levezetés"):
        return "none", f"BE marad: a vendég melegebbet kér, nappal az 1-es végig megy (most {ctx['t2']:.1f} °C)"
    n = min(FLOOR_H, left)
    low = min_in(fc["off"], n)
    if low >= LOW_C + (0.0 if why.startswith("levezetés") else FLOOR_OFF):
        return act, why
    return "none", f"BE marad: ha most KI, {n:.1f} órán belül {low:.1f} °C-ig hűlne (alsó határ 20 °C); most {ctx['t2']:.1f} °C"


def _rules(ctx: dict) -> tuple[str, str]:
    """A döntés tiszta függvényként (tesztelhető). Visszaad: (action, reason); action:
    'none' | 'on1' | 'off' | 'pause' (éjszakai szünet, mint az off) | 'off3' | 'down' (2-3 fokozatról vissza 1-esre). ctx kulcsai: now, t2, tr2, t3, stage, s3_on, windows_open,
    fresh, guest_key, checkout, next_arrival, t_out_min, last_action (dict: kind, at),
    actions_24h, override (dict: kind 'on'|'off', at, guest_key) vagy None."""
    now = ctx["now"]
    t2, tr, t3 = ctx.get("t2"), ctx.get("tr2"), ctx.get("t3")
    stage = ctx.get("stage") or 0
    on = stage > 0
    # kijelentkezés után a kályha KI: a napi korlátok, a régi naptár és a kézi kapcsolás 4 órás türelme sem tartja vissza
    lf, arr_n = ctx.get("left"), ctx.get("next_arrival")
    after = lf is not None and not ctx.get("guest_key") and (
        arr_n is None or (arr_n - now).total_seconds() / 3600 > PREHEAT_H + ctx.get("check_gap_h", 4.0) / 2)
    if after and on:
        o = ctx.get("override")
        age = (now - o["at"]).total_seconds() / 3600 if o and o.get("kind") == "on" and o["at"] >= lf else None
        if age is None:
            return "off", f"{LEFT_TAG}: a kályha KI"
        if age >= LEFT_ON_H - 0.05:
            return "off", f"{LEFT_TAG} valaki {age:.1f} órája újra bekapcsolta: a kályha KI"
        return "none", f"{LEFT_TAG} valaki bekapcsolta {age:.1f} órája: legfeljebb {LEFT_ON_H} óráig mehet"
    # nyitott szobaablaknál nem fűtünk, akkor sem, ha a vendég kapcsolta be (a tulaj, 2026.12.26)
    if on and (ctx.get("win_open_h") or 0) >= WIN_OPEN_H and (ctx.get("win_offs") or 0) < WIN_MAX_OFFS \
            and (ctx.get("actions_24h") or 0) < HARD_MAX_24H:
        return "off", f"{WIN_TAG} {math.floor(ctx['win_open_h'] * 60 + 0.5)} perce: a kályha KI, becsukás után újra döntök"
    if t2 is None:
        return "none", "nincs friss nagyszoba-hőfok, nem döntök"
    pf = ctx.get("pref") or 0.0
    lo, hi = band(now + timedelta(hours=5), pf)
    pred = t2 + max(-0.4, min(0.4, tr or 0.0)) * 3
    ov = ctx.get("override")
    last = ctx.get("last_action") or {}
    since_last = (now - last["at"]).total_seconds() / 3600 if last.get("at") else 99
    n_auto = ctx["auto_24h"] if ctx.get("auto_24h") is not None else (ctx.get("actions_24h") or 0)
    capped = n_auto >= MAX_ACTIONS_24H          # a tulaj kérései nem számítanak bele
    # szellőztetés: nyitott ablak, vagy az ablak miatti KI után a becsukás óta még nem telt el 15 perc
    airing = bool(ctx.get("windows_open")) or bool(last.get("win") and ctx.get("win_closed_h") is not None
                                                   and ctx["win_closed_h"] < WIN_BACK_H)
    resting = last.get("kind") == "off" and not last.get("win") and since_last < MIN_OFF_H   # ablak miatti KI után nem kell 3 óra

    # 0. kemény határok: minden kímélő várakozást felülírnak (a napi 8-as korlátot is, de legfeljebb 12 / 24 óra)
    inside = bool(ctx.get("guest_key")) or bool(ctx.get("presence_recent"))
    by_hand = bool(ov) and ov.get("kind") == "on" and ov.get("guest_key") == ctx.get("guest_key")
    guest_on = by_hand or warm_fresh(ctx) or day_on(ctx)     # friss „fázom” jel: a saját határunk helyett a 23 °C-os plafon él
    hard_ok = (ctx.get("actions_24h") or 0) < HARD_MAX_24H
    if on:
        own, cap = own_max(pf, now), cap_c(now, pf)
        lim, tag = (cap, CAP_TAG + (" (most 23,5)" if cap > CAP_C else "")) if guest_on else (own, f"{HI_TAG} ({own:.1f} °C)")
        pk = peak_at(ctx, stage)
        re_on = by_hand and bool(last.get("cap")) and ov["at"] > last["at"] \
            and (now - ov["at"]).total_seconds() / 3600 < CAP_REARM_H
        young = not guest_on and last.get("kind") == "on" and since_last < 1
        hard = t2 >= CAP_HARD_C + cap - CAP_C if guest_on else t2 >= lim + 0.3
        if (guest_on or hard_ok or hard) and (hard or (not re_on and not young and (t2 >= lim or pk >= lim))):
            k = stage - 1
            while k >= 1 and peak_at(ctx, k) >= lim:
                k -= 1
            if t2 >= lim:
                k = 0
            why = f"{tag}: most {t2:.1f} °C, várható csúcs {pk:.1f} °C"
            gas = " (melegebbet a gázkonvektor ad)" if guest_on else ""
            if k >= 2 and ctx.get("s3_on"):
                return "off3", f"{why}: a 3. fokozat KI{gas}"
            if k >= 1 and stage >= 2:
                return "down", f"{why}: vissza 1-esre{gas}"
            return "off", f"{why}: a kályha KI{gas}"
        if re_on and pk >= lim:
            age = (now - ov["at"]).total_seconds() / 3600
            return "none", f"{CAP_TAG}: a vendég {age:.1f} órája újra bekapcsolta, egy órát várok (most {t2:.1f}, várható csúcs {pk:.1f} °C)"
    elif inside and hard_ok and not airing and (since_last >= 1 or last.get("win")):
        co = ctx.get("checkout")
        left = (co - now).total_seconds() / 3600 if co and now < co else 99
        # a levezetés idején is az előrejelzés dönt (a tulaj, 2027.01.02.), de csak 19,8 °C alatti jóslatra kapcsol
        winding = left <= lead_h(ctx.get("t_out_min")) + ctx.get("check_gap_h", 4.0) / 2
        if left >= LAST_ON_H:
            h = min(3.0, left)
            guest_off = bool(ov) and ov.get("kind") == "off" and not ov.get("stage") and ov.get("guest_key") == ctx.get("guest_key")
            fc = ctx.get("fc")
            actual, lim = guest_off or (winding and not fc), LOW_C - WIND_LOW if winding else LOW_C + FLOOR_ON
            if not actual and fc:
                # előre, az előrejelzésből: a kályha 3-6 óra alatt hat, ezért 6 órára nézünk előre
                low = min_in(fc["off"], min(FLOOR_H, left))
                if min(t2, low) < lim:
                    i = next((k for k, x in enumerate(fc["off"]) if x < lim), 0)
                    return "on1", f"{LO_TAG}, előre: most {t2:.1f} °C, kályha nélkül {i + 1} óra múlva {fc['off'][i]:.1f}, {FLOOR_H} órán belül {low:.1f} °C lenne: BE"
            low = t2 if actual else t2 + _clamp(tr or 0.0, -0.4, 0.0) * h
            if low < LOW_C and (actual or not fc):
                how = "kevés," if guest_off or winding else f"{h:.1f} óra múlva kb. {low:.1f} °C lenne:"
                return "on1", f"{LO_TAG}: most {t2:.1f} °C, {how} BE"

    # 1. kézi beavatkozás tisztelete
    if ov and ov.get("guest_key") == ctx.get("guest_key"):
        age = (now - ov["at"]).total_seconds() / 3600
        if ov["kind"] == "on":
            if ctx.get("s3_on") and age >= STAGE3_H and t2 >= lo and not capped:
                return "off3", f"a vendég 3 fokozatra tette {age:.1f} órája; a 3. fokozat lejjebb (a szoba {t2:.1f} °C)"
            if age < OVERRIDE_H:
                return "none", f"a vendég kézzel BE-kapcsolta {age:.1f} órája: 4 óráig nem nyúlok hozzá"
            # 4 óra után a termosztát dönt, a kérése szerint megemelt célsávval
        elif ov["kind"] == "off":
            if age < OVERRIDE_H:
                return "none", f"a vendég kézzel KI-kapcsolta {age:.1f} órája: 4 óráig nem nyúlok hozzá"
            if not on and not ov.get("stage") and t2 >= 20.0:
                return "none", f"a vendég nem kért fűtést; {t2:.1f} °C mellett nem kapcsolom vissza (20 °C alatt igen)"

    if capped:
        return "none", f"24 órán belül már {n_auto} kapcsolás volt, kímélem a kapcsolót"

    # 2. üres lakás
    if (ctx.get("fresh") or after) and not ctx.get("guest_key") and (not ctx.get("presence_recent") or after):
        na = ctx.get("next_arrival")
        if na is None or (na - now).total_seconds() / 3600 > PREHEAT_H + ctx.get("check_gap_h", 4.0) / 2:
            if on:
                return "off", f"üres lakás, {PREHEAT_H} órán belül nincs érkezés"
            if t2 < FROST_C:
                return "on1", f"üres lakás, de {t2:.1f} °C: fagyvédő temperálás ({FROST_C:.0f} °C alatt)"
            return "none", "üres lakás, a kályha KI marad"

    # 3. távozás előtti levezetés
    co = ctx.get("checkout")
    if co and now < co:
        lh = lead_h(ctx.get("t_out_min"))
        na = ctx.get("next_arrival")
        if na is not None and (na - co).total_seconds() / 3600 <= 8:
            # vendégcsere ugyanaznap: rövid levezetés (3 óra), hogy az új vendég ne hideg lakásba érkezzen
            lh = min(lh, 3.0)
        # a következő ellenőrzésig hátralévő idő felét is beszámítjuk, hogy ne késsünk le a levezetésről
        if (co - now).total_seconds() / 3600 <= lh + ctx.get("check_gap_h", 4.0) / 2:
            if on and since_last >= 1 and t2 >= LOW_C + 0.3:
                return "off", f"levezetés: kijelentkezés {co.astimezone(BUDAPEST):%H:%M}, {lh:.1f} órával előtte KI (kint min. {ctx.get('t_out_min')})"
            if not on and t2 < 19.5 and (co - now).total_seconds() / 3600 >= LAST_ON_H:
                return "on1", f"levezetés közben {t2:.1f} °C, túl hideg: BE"
            return "none", f"levezetés: kijelentkezésig KI marad ({co.astimezone(BUDAPEST):%H:%M})"
        left, fce = (co - now).total_seconds() / 3600, ctx.get("fc")
        i10, i7 = math.ceil(left), max(1, math.ceil(left - 3))
        if left <= EVE_FROM_H and lh > 3.0 and fce and len(fce["off"]) >= i10:
            up = 0.5 if pf >= 1 else 0.0
            a7, a10 = fce["off"][i7 - 1], fce["off"][i10 - 1]
            miss = max(EVE_C7 + up - a7, EVE_C10 + up - a10)
            say = f"levezetés: kályha nélkül 7:00-kor kb. {a7:.1f}, kijelentkezéskor kb. {a10:.1f} °C lesz"
            if on and miss <= 0 and since_last >= (EVE_ON_H if last.get("kind") == "on" else 1):
                return "off", f"{say}, ez elég: KI"
            if not on and miss <= EVE_BACK:
                return "none", f"{say}: KI marad"
            if not on and not airing and since_last >= 1:
                return "on1", f"{say}, ez kevés: BE"

    # 4. érkezés előtti előfűtés: csak ha hideg a lakás; cél a fogadáskor 20,5-21,5 °C a nagy szobában
    arr = ctx.get("arrival") or (None if ctx.get("guest_key") else ctx.get("next_arrival"))
    if arr is not None and now < arr and (arr - now).total_seconds() / 3600 <= PREHEAT_H + ctx.get("check_gap_h", 4.0) / 2:
        lo, hi = ARRIVAL_BAND
        h = (arr - now).total_seconds() / 3600
        # várható hőfok az érkezéskor: a mostani trend szerint, de a gáz miatt kb. 19 °C alá nem hűl
        p_arr = t2 + max(-0.3, min(0.3, tr or 0.0)) * h
        if t2 >= EMPTY_FLOOR_C:
            p_arr = max(p_arr, EMPTY_FLOOR_C)
        if ctx.get("gas_high"):
            p_arr += 0.5           # feltekert gáz: a nagy szoba a kétszárnyú ajtón át is melegszik
        when = arr.astimezone(BUDAPEST).strftime("%H:%M")
        if on:
            if stage >= 2 and since_last >= 1 and not ctx.get("s3_on") and (pred >= (lo + hi) / 2 or t2 >= lo + 0.3):
                return "down", f"érkezés {when}: {stage} fokozat, most {t2:.1f} °C, cél {lo}-{hi}: vissza 1-esre"
            if last.get("kind") == "on" and since_last < MIN_ON_H:
                return "none", f"érkezés {when}: előfűtés {since_last:.1f} órája, legalább {MIN_ON_H:.0f} óráig marad"
            if (pred >= hi + 0.3 and p_arr >= hi) or t2 >= hi + 0.5:
                return "off", f"érkezés {when}: most {t2:.1f}, várható {pred:.1f} °C, cél {lo}-{hi}: elég meleg, KI"
            return "none", f"érkezés {when}: előfűtés BE marad (most {t2:.1f}, cél {lo}-{hi})"
        if resting:
            return "none", f"érkezés {when}: KI {since_last:.1f} órája, legalább {MIN_OFF_H:g} óráig marad"
        if airing:
            return "none", f"érkezés {when}: nyitott ablak, most nem kapcsolok BE"
        if p_arr < lo:
            return "on1", f"érkezés {when}: most {t2:.1f} °C, érkezéskor kb. {p_arr:.1f} lenne, cél {lo}-{hi}: előfűtés 1-es fokozattal"
        return "none", f"érkezés {when}: most {t2:.1f} °C, érkezéskor kb. {p_arr:.1f}, cél {lo}-{hi}: nem kell előfűtés"

    # nappal végig BE a melegebbet kérő vendégnél; a plafon miatti KI után a teljes pihenőt megvárjuk
    if not on and day_on(ctx) and not airing and since_last >= 0.98 and not (last.get("cap") and resting) \
            and peak_at(ctx, 1) < cap_c(now, pf) - 0.2:
        return "on1", f"a vendég melegebbet kér ({pf:+.1f} °C), nappal az 1-es végig megy: most {t2:.1f} °C, BE"

    # 5. termosztát az előrejelzésből (2026.12.26): nem a mostani hőfok számít, hanem hogy hova érkezik. A kályha 3-5
    # óra késéssel hat: BE, ha nélküle 3-5 óra múlva a sáv alá érne; KI, ha nélküle is a sávban marad, vagy túlmenne.
    if ctx.get("fc"):
        fc, gas_off = ctx["fc"], 0.5 if ctx.get("gas_high") else 0.0

        def bd(i):
            return band(now + timedelta(hours=i), pf)

        def low(xs, a, b, d):
            return next((i for i in range(a, min(b, len(xs)) + 1) if xs[i - 1] < bd(i)[0] + d), 0)

        def at(i):
            return f"{(now + timedelta(hours=i)).astimezone(BUDAPEST):%H:%M}-kor kb. {fc['off'][i - 1]:.1f}"
        cel = f", a vendég kérése {pf:+.1f}" if pf else ""
        if on:
            hi_n = band(now, pf)[1]
            held = bool(ov) and ov.get("kind") == "on" and ov.get("guest_key") == ctx.get("guest_key")   # a 4 óra letelt
            if stage >= 2 and since_last >= 1 and (not ctx.get("s3_on") or held) and (t2 >= hi_n or not low(fc["one"], 1, FLOOR_H, 0)):
                return "down", f"{stage} fokozat: 1-esen is a sávban marad (most {t2:.1f} °C{cel}): vissza 1-esre"
            if last.get("kind") == "on" and since_last < MIN_ON_H:
                return "none", f"BE {since_last:.1f} órája, legalább {MIN_ON_H:.0f} óráig marad"
            n = 4 if ctx.get("gas_high") else FLOOR_H
            if not low(fc["off"], 2, n, 0.1):
                return "off", f"a kályha nélkül is a célsávban marad: most {t2:.1f}, {at(n)} °C (sáv {bd(n)[0]}-{bd(n)[1]}{cel}): KI"
            over = 0 if t2 >= hi_n + 0.3 else next((i + 1 for i, x in enumerate(fc["one"][:4]) if x >= bd(i + 1)[1] + 0.3), -1)
            if over >= 0 and not low(fc["off"], 2, 3, 0):
                return "off", f"{f'{over} óra múlva' if over else 'most'} a célsáv fölött lenne ({fc['one'][over - 1] if over else t2:.1f} °C{cel}): KI, a tárolt hő kitart"
            return "none", f"BE marad: most {t2:.1f}, nélküle {at(4)} °C lenne (sáv {bd(4)[0]}-{bd(4)[1]}{cel})"
        # friss jel, és a szoba még a célsáv alatt: a 3 órás pihenőt nem várjuk ki (1 órát igen), ha a plafon alatt marad
        if warm_fresh(ctx) and not airing and since_last >= 0.98 and t2 < band(now, pf)[0] and peak_at(ctx, 1) < cap_c(now, pf) - 0.2:
            return "on1", f"a vendég {(now - ctx['warm_at']).total_seconds() / 3600:.1f} órája jelezte, hogy fázik, és a szoba {t2:.1f} °C, a célsáv alatt{cel}: BE"
        if resting:
            return "none", f"KI {since_last:.1f} órája, legalább {MIN_OFF_H:g} óráig marad"
        if airing:
            return "none", "nyitott ablak: most nem kapcsolok BE"
        i = low(fc["off"], 3, 5, -gas_off)
        if i:
            return "on1", f"előre: most {t2:.1f} °C, kályha nélkül {at(i)} °C lenne, a célsáv akkor {bd(i)[0]}-{bd(i)[1]}{cel}: BE"
        if gas_off and low(fc["off"], 3, 5, 0):
            return "none", f"a gázkonvektort feljebb tekerték (polc {ctx.get('t12')} °C): a kályha vár, most {t2:.1f}"
        return "none", f"KI marad: most {t2:.1f}, {at(5)} °C, sáv {bd(5)[0]}-{bd(5)[1]}{cel}"

    # tartalék, ha nincs előrejelzés (kevés előzmény): a régi, trend szerinti termosztát
    if on:
        # 2-3 fokozatról vissza 1-esre: nem teljes lekapcsolás, ezért már 1 óra után (óránkénti ellenőrzésnél)
        if stage >= 2 and since_last >= 1 and not ctx.get("s3_on") and (pred >= (lo + hi) / 2 or t2 >= lo + 0.3):
            return "down", f"{stage} fokozat: várható {pred:.1f} °C (most {t2:.1f}), sáv {lo}-{hi}: vissza 1-esre"
        if last.get("kind") == "on" and since_last < MIN_ON_H:
            return "none", f"BE {since_last:.1f} órája, legalább {MIN_ON_H:.0f} óráig marad"
        if (pred >= hi + 0.3 and (t3 is None or t3 >= 30)) or t2 >= hi + 0.8:
            return "off", f"várható {pred:.1f} °C 3 óra múlva (most {t2:.1f}, trend {tr if tr is None else round(tr, 2)}), sáv {lo}-{hi}, kályha mögött {t3}"
        # feltöltött kályha, emelkedő szoba: a késés miatt a meleg még órákig jön, ne fűtsünk túl
        if t3 is not None and t3 >= CHARGED_T3 and (tr or 0) > 0 and pred >= hi - 0.2:
            return "off", f"feltöltött kályha (mögötte {t3:.1f} °C), a szoba emelkedik: most {t2:.1f}, várható {pred:.1f}, sáv {lo}-{hi}: KI, a tárolt hő kitart"
        # feltekert gázkonvektor: a gáz olcsóbb hője is jön, a kályha korábban leállhat
        if ctx.get("gas_high") and t3 is not None and t3 >= 28 and pred >= lo + 0.3 and since_last >= MIN_ON_H:
            return "off", f"a gázkonvektort feljebb tekerték (polc {ctx.get('t12')} °C), a szoba {t2:.1f}, várható {pred:.1f}, sáv {lo}-{hi}: a kályha KI, a gáz fűt"
        # éjszakai szünet: az esti körben KI, ha van tárolt hő és a szoba elég meleg; hajnalban újra dönt
        tmin = ctx.get("t_out_min")
        if stage == 1 and now.astimezone(BUDAPEST).hour in PAUSE_HOURS and t3 is not None and t3 >= PAUSE_T3 \
                and (tmin is None or tmin > PAUSE_NO_BELOW):
            need = PAUSE_MIN_C + (0.5 if tmin is not None and tmin < 0 else 0.0) - (0.3 if ctx.get("gas_high") else 0.0)
            if t2 >= need:
                return "pause", f"éjszakai szünet: kályha mögött {t3:.1f} °C (tárolt hő), nagy szoba {t2:.1f} °C, kint min. {tmin}: KI, hajnalban újra döntök"
        return "none", f"BE marad: most {t2:.1f}, várható {pred:.1f}, sáv {lo}-{hi}"
    if resting:
        return "none", f"KI {since_last:.1f} órája, legalább {MIN_OFF_H:g} óráig marad"
    loc = now.astimezone(BUDAPEST)
    in_night = loc.hour >= 22 or loc.hour + loc.minute / 60 < PAUSE_RESUME_H
    if last.get("pause") and in_night and since_last < 6 and t2 >= LOW_C:
        return "none", f"éjszakai szünet tart (02:30-ig), a nagy szoba {t2:.1f} °C"
    if airing:
        return "none", "nyitott ablak: most nem kapcsolok BE"
    if ctx.get("gas_high") and t2 >= lo - 0.5:
        return "none", f"a gázkonvektort feljebb tekerték (polc {ctx.get('t12')} °C): a kályha vár, most {t2:.1f}, sáv {lo}-{hi}"
    if pred <= lo or (t3 is not None and t3 <= 27 and t2 <= hi):
        return "on1", f"várható {pred:.1f} °C 3 óra múlva (most {t2:.1f}), sáv {lo}-{hi}, kályha mögött {t3}"
    return "none", f"KI marad: most {t2:.1f}, várható {pred:.1f}, sáv {lo}-{hi}"


def sync_edge(direction: str) -> int:
    """Állapot és napló a Supabase-es szabályzó ("stove" függvény) és a titkosított fájl között.
    feltolt: a fájl állapota (utolsó művelet, kézi beavatkozás, vendégek, foglalások, gázjel) az edge_state
    "stove" sorába, a napló utolsó 14 napja a stove_log táblába (egyszer, az áthelyezéskor);
    naplo: a stove_log utolsó 30 napja és az állapot vissza a fájlba, hogy a munkamenet olvashassa."""
    sb, pw = SupabaseRest.from_env(), password_from_env()
    state = read_encrypted_json(OUT, pw) if OUT.exists() else {}
    if direction == "feltolt":
        st = {k: v for k, v in state.items() if k != "log"}
        sb.upsert("edge_state", [{"key": "stove", "value": st, "updated_at": datetime.now(timezone.utc).isoformat()}], "key")
        cut = (datetime.now(timezone.utc) - timedelta(days=14)).isoformat()
        rows = [{"t": e["t"], "done": bool(e.get("done")), "action": e.get("action") or "none", "entry": e}
                for e in state.get("log", []) if e.get("t", "") >= cut]
        first = sb.select("stove_log", "t", order="t.asc", limit="1")
        if first:                          # csak a Supabase-es körök előtti sorok (újrafuttatva sincs dupla)
            t0 = parse_ts(first[0]["t"])
            rows = [r for r in rows if parse_ts(r["t"]) < t0]
        for i in range(0, len(rows), 200):
            sb.insert("stove_log", rows[i:i + 200])
        print(f"Feltöltve: állapot, {len(rows)} naplósor.")
        return 0
    since = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    log, off = [], 0
    while True:
        part = sb.select("stove_log", "entry", t=f"gte.{since}", order="t.asc", offset=str(off), limit="1000")
        log += [r["entry"] for r in part]
        if len(part) < 1000:
            break
        off += 1000
    edge = sb.select("edge_state", "key,value", key="in.(stove,stove_mode)")
    vals = {r["key"]: r["value"] for r in edge}
    out = dict(vals.get("stove") or {}, log=log, mode=vals.get("stove_mode"))
    write_encrypted_json(OUT, out, pw)
    print(f"Letöltve: {len(log)} naplósor.")
    return 0


def main() -> int:
    mode = (os.environ.get("STOVE_MODE") or "dontes").strip().lower()
    if mode in ("feltolt", "naplo"):
        return sync_edge(mode)
    if mode not in ("dontes", "szaraz", "be2"):
        print("Ismeretlen mód.")
        return 1
    if mode in ("dontes", "be2"):
        from .boiler_test import edge_stove_live
        if edge_stove_live(SupabaseRest.from_env()):
            print("A kályhát a Supabase-es szabályzó viszi (éles mód): itt nem kapcsolok. Be2: a Kályha-szabályzó telepítése (Supabase), be2.")
            return 1
    if mode in ("dontes", "be2") and (os.environ.get("STOVE_CONFIRM") or "").strip().upper() != "IGEN":
        print("Nincs megerősítve (confirm = IGEN kell). Semmi nem történt.")
        return 1
    now = datetime.now(timezone.utc)
    sb, tc, pw = SupabaseRest.from_env(), TuyaClient.from_env(), password_from_env()
    state = read_encrypted_json(OUT, pw) if OUT.exists() else {}
    state.setdefault("log", [])
    state.setdefault("guests", {})
    entry: dict = {"t": now.isoformat(timespec="seconds"), "mode": mode}
    try:
        devs = sb.select("devices", "pink,tuya_device_id,meta")
        dev = {d["pink"]: d for d in devs}
        snap = snapshot(devs, sb.select("device_latest", "pink,ts,online,status"))

        def tval(p):
            d = snap.get(p)
            if not d or d.get("online") is False:
                return None
            # a Tuya "utolsó jelentés" ideje (update_time) nem minden eszköznél frissül adatküldéskor: a 12-es
            # polci hőmérő hőfoka és párája 12.13 óta változik, a Tuya-ideje mégis áll (2026.12.15). Ezért a
            # sor saját ideje (device_latest.ts, változáskor és óránként íródik) is számít, a frissebb dönt
            t = max([x for x in (last_report(d), parse_ts(d.get("ts"))) if x is not None], default=None)
            # a hőmérők csak változáskor jelentenek: online állapotban a régebbi érték is él. A 12-es és a 13-as
            # akár egy napig hallgat; a nagy szoba hőmérője (2) nyugodt üres lakásban 4-5 órát (2026.12.14:
            # 279 perc), ezért a többinél 12 óra, különben az előfűtés döntése elmaradna
            max_h = 24 if p in ("12", "13") else 12
            return None if t is None or now - t > timedelta(hours=max_h) else temp_of(d["status"], d.get("meta"))
        hist = sb.select("device_status", "pink,ts,status", pink="in.(2)",
                         ts=f"gte.{(now - timedelta(hours=4)).isoformat()}", order="ts.asc", limit="500")
        meta2 = (dev.get("2") or {}).get("meta")
        hpts = []
        for r in hist:
            v = temp_of(r.get("status") or {}, meta2)
            t = last_report(r)
            if v is not None and t is not None and now - t <= timedelta(hours=3):
                hpts.append((t, v))
        prev = sb.select("device_status", "pink,ts,status", pink="eq.2",
                         ts=f"lt.{(now - timedelta(hours=3)).isoformat()}", order="ts.desc", limit="1")
        anchor = temp_of(prev[0].get("status") or {}, meta2) if prev else None
        if hist and anchor is None:
            older = [temp_of(r.get("status") or {}, meta2) for r in hist
                     if (last_report(r) or now) < now - timedelta(hours=3)]
            older = [v for v in older if v is not None]
            anchor = older[-1] if older else None
        t2 = tval("2")
        pts = series(hpts, anchor, now, t2)
        wx = sb.select("weather_hourly", "ts,temp,radiation", ts=f"gte.{(now - timedelta(hours=1)).isoformat()}",
                       order="ts.asc", limit="24")
        # gázkonvektor-jel: a polci (12) és a kis szobai (1) hőmérő 28 órás előzménye
        gh = sb.select("device_status", "pink,ts,status", pink="in.(1,12)",
                       ts=f"gte.{(now - timedelta(hours=28)).isoformat()}", order="ts.asc", limit="1000")
        gser = {"1": [], "12": []}
        for r in gh:
            v = temp_of(r.get("status") or {}, (dev.get(r["pink"]) or {}).get("meta"))
            t = parse_ts(r.get("ts"))
            if v is not None and t is not None:
                gser[r["pink"]].append((t, v))
        temps = [w["temp"] for w in wx if w.get("temp") is not None]
        # a következő 12 óra előrejelzése a plafonhoz: átlagos kinti hőfok és várható napsütés (kWh/m²)
        fut = [w for w in wx if (parse_ts(w.get("ts")) or now) >= now - timedelta(minutes=30)][:12]
        ft = [w["temp"] for w in fut if w.get("temp") is not None]
        fr = [w["radiation"] for w in fut if w.get("radiation") is not None]
        t_out_mean12 = sum(ft) / len(ft) if ft else None
        sun12 = sum(fr) / 1000 if fr else None
        rows = sb.select("bookings", "source,kind,start_date,end_date",
                         end_date=f"gte.{(now.astimezone(BUDAPEST).date() - timedelta(days=1)).isoformat()}",
                         order="start_date.asc", limit="200")
        known = state.setdefault("stays", {})
        if not known:                      # első futás: a korábbi naplóból (vendég-kulcsok)
            for e in state.get("log", []):
                gk = (e.get("guest_key") or "").split(":")
                if len(gk) == 3 and (f"{gk[0]}:{gk[2]}" not in known or gk[1] < known[f"{gk[0]}:{gk[2]}"]):
                    known[f"{gk[0]}:{gk[2]}"] = gk[1]
        seen = state.setdefault("seen", {})
        today_s = now.astimezone(BUDAPEST).date().isoformat()
        rows = merge_stays(rows, known, seen, today_s)
        rows = keep_started(rows, known, today_s, seen)
        cut = (now.astimezone(BUDAPEST).date() - timedelta(days=14)).isoformat()
        for k in [k for k in known if k.split(":")[-1] < cut]:
            known.pop(k)
        for k in [k for k in seen if k.split(":")[-1] < cut]:
            seen.pop(k)
        stay = stay_info(rows, now)
        fresh = calendars_fresh(sb, now)
        # élő kapcsolóállás és mért W a Tuyából (ez a hiteles)
        pid, xid = (dev.get("P") or {}).get("tuya_device_id"), (dev.get("X5") or {}).get("tuya_device_id")
        st = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{pid}/status") or []}
        sw = {c: st.get(c) for c in ("switch_1", "switch_2", "switch_3")}
        stage = sum(1 for v in sw.values() if v is True)
        xs = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{xid}/status") or []} if xid else {}
        w = watts_of(xs, (dev.get("X5") or {}).get("meta")) if xs else None
        win = {p: open_of((snap.get(p) or {}).get("status") or {}) for p in WINDOWS}
        # szobaablakok percre pontosan a naplóból; a vendég eltolása (gesztusok) az éles, Supabase-es állapotból
        wr = sb.select("device_status", "pink,ts,status", pink=f"in.({','.join(ROOM_WINDOWS)})",
                       ts=f"gte.{(now - timedelta(hours=26)).isoformat()}", order="ts.asc", limit="1000")
        wr += [dict(snap[p], pink=p) for p in ROOM_WINDOWS if snap.get(p)]
        w_since, w_closed = win_state([(r["pink"], parse_ts(r.get("ts")) or now, open_of(r.get("status") or {})) for r in wr
                                       if (snap.get(r["pink"]) or {}).get("online") is not False], now)
        try:
            est = (sb.select("edge_state", "value", key="eq.stove") or [{}])[0].get("value") or {}
        except Exception:  # noqa: BLE001
            est = {}
        epref = est.get("pref") or {}
        pref = float(epref.get("off") or 0) if epref.get("guest_key") == stay["guest_key"] else 0.0
        wms = warm_at(epref.get("g") or []) if epref.get("guest_key") == stay["guest_key"] else None
        wat = datetime.fromtimestamp(wms / 1000, timezone.utc) if wms else None
        # kézi beavatkozás: az utoljára látott álláshoz képest
        mine = state.get("set")
        ov = state.get("override")
        came = manual_from(stage, (mine.get("stage") or 0) if mine is not None else None, state.get("last_stage"),
                           ov.get("stage") if ov else None)
        state["last_stage"] = stage
        if came is not None:
            kind = "on" if stage > came else "off"
            ov = {"kind": kind, "at": now.isoformat(timespec="seconds"), "stage": stage, "from": came,
                  "t2": t2, "guest_key": stay["guest_key"]}
            state["override"] = ov
            g = state["guests"].setdefault(stay["guest_key"] or "?", {"on_at": [], "off_at": []})
            g["on_at" if kind == "on" else "off_at"].append({"t": ov["at"], "t2": t2, "stage": stage})
            entry["override_detected"] = ov
        if ov and ov.get("guest_key") != stay["guest_key"]:
            state.pop("override", None)
            ov = None
        rad = next((w.get("radiation") for w in wx if w.get("radiation") is not None), None)
        gs = gas_signal(gser["12"], gser["1"], now, rad)
        gstate = state.get("gas") or {}
        if gs.get("boost"):
            gstate = {"since": gstate.get("since") or now.isoformat(timespec="seconds"),
                      "seen": now.isoformat(timespec="seconds"), "sig": gs}
        elif gstate.get("seen") and (now - datetime.fromisoformat(gstate["seen"]) > timedelta(hours=GAS_HOLD_H)
                                     or (gs.get("base") is not None and gs.get("gap") is not None
                                         and gs["gap"] < gs["base"] + 0.4)):
            gstate = {}            # a különbség visszaállt vagy régen volt jel: a gáz valószínűleg visszavéve
        state["gas"] = gstate
        entry["gas"] = gs
        try:                                     # jelenlét (024): 8 órán belüli jel = nem üres a lakás
            pr = sb.select("presence", "last_at", id="eq.1")
            pt = parse_ts(pr[0]["last_at"]) if pr and pr[0].get("last_at") else None
        except Exception:  # noqa: BLE001
            pt = None
        presence_recent = presence_recent_of(pt, rows, now)
        last = state.get("last_action")
        acts = [e for e in state["log"] if e.get("action") not in (None, "none") and e.get("done")
                and now - datetime.fromisoformat(e["t"]) < timedelta(hours=24)]
        ctx = {"now": now, "t2": t2, "tr2": trend(pts, now), "t3": tval("3"), "t1": tval("1"), "t4": tval("4"), "t12": tval("12"), "t13": tval("13"),
               "stage": stage, "s3_on": sw.get("switch_3") is True, "w": w,
               "windows_open": w_since is not None, "pref": pref, "warm_at": wat,
               "win_open_h": (now - w_since).total_seconds() / 3600 if w_since else None,
               "win_closed_h": (now - w_closed).total_seconds() / 3600 if w_closed else None,
               "win_offs": (est.get("win") or {}).get("offs") or 0, "fresh": fresh,
               "guest_key": stay["guest_key"], "checkout": stay["checkout"], "next_arrival": stay["next_arrival"],
               "arrival": stay.get("arrival"), "left": stay.get("left"),
               "t_out_now": temps[0] if temps else None, "check_gap_h": CHECK_GAP_H,
               "t_out_min": min(temps[:12]) if temps else None,
               "last_action": {"kind": last["kind"], "at": datetime.fromisoformat(last["at"]),
                               "pause": bool(last.get("pause")), "cap": bool(last.get("cap")), "win": bool(last.get("win"))} if last else None,
               "t_out_mean12": t_out_mean12, "sun12": sun12,
               "actions_24h": len(acts), "auto_24h": auto_count(e.get("mode") for e in acts), "gas_high": bool(gstate), "presence_recent": presence_recent,
               "override": dict(ov, at=datetime.fromisoformat(ov["at"])) if ov else None}
        hr = [{"t": datetime.fromisoformat(e["t"]).timestamp(), "w": e.get("w"), "t1": e.get("t1"), "t2": e.get("t2"),
               "to": e.get("t_out_now"), "win": bool(e.get("windows_open"))} for e in state["log"][-200:]
              if now - datetime.fromisoformat(e["t"]) < timedelta(hours=49)]
        hr.sort(key=lambda r: r["t"])
        hr.append({"t": now.timestamp(), "w": w, "t1": ctx["t1"], "t2": t2, "to": ctx["t_out_now"], "win": ctx["windows_open"]})
        fu = [(parse_ts(x["ts"]).timestamp(), x["temp"], x.get("radiation") or 0) for x in wx if x.get("temp") is not None]
        ctx["fc"] = forecast(hr, fu, now.timestamp(), w if w is not None else stage * 1040) if t2 is not None else None
        if mode == "be2":
            # a tulaj kérése: 2 fokozat (a Switch 1 mellé a Switch 2); a szabályzó ezt a saját állításának veszi
            action, reason = ("on2", "a tulaj kérése: 2 fokozat") if stage < 2 else ("none", "már legalább 2 fokozaton")
        else:
            action, reason = decide(ctx)
        entry.update({k: (v.isoformat(timespec="seconds") if isinstance(v, datetime) else v)
                      for k, v in ctx.items() if k not in ("now", "last_action", "override")})
        entry.update({"switches": sw, "windows": win, "action": action, "reason": reason, "done": False,
                      "peak": round(peak_at(ctx, stage), 2) if t2 is not None and stage > 0 else None})
        # hőmérők frissessége (diagnosztika): online, utolsó jelentés óta eltelt perc, pára
        seen = {}
        for p in ("1", "2", "3", "4", "12", "13", "5", "6", "7", "8", "9", "10"):
            d = snap.get(p)
            if d:
                lr = last_report(d)
                st = d.get("status") or {}
                rt = parse_ts(d.get("ts"))
                seen[p] = {"online": d.get("online"), "age_min": None if lr is None else round((now - lr).total_seconds() / 60),
                           "row_age_min": None if rt is None else round((now - rt).total_seconds() / 60),
                           "hum": st.get("va_humidity", st.get("humidity_value")),
                           "bat": st.get("battery_percentage", st.get("va_battery", st.get("battery_state")))}
        entry["seen"] = seen
        if mode in ("dontes", "be2") and action != "none":
            codes = {"on1": [("switch_1", True)], "off3": [("switch_3", False)],
                     "on2": [(c, True) for c in ("switch_1", "switch_2") if sw.get(c) is not True],
                     "down": [(c, False) for c in ("switch_3", "switch_2") if sw.get(c) is True],
                     "off": [(c, False) for c in ("switch_3", "switch_2", "switch_1") if sw.get(c) is True]}
            codes["pause"] = codes["off"]
            codes = codes[action]
            for i, (c, v) in enumerate(codes):
                if i:
                    time.sleep(GAP_S)
                tc.request("POST", f"/v1.0/iot-03/devices/{pid}/commands", body={"commands": [{"code": c, "value": v}]})
            time.sleep(5)
            st2 = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{pid}/status") or []}
            stage2 = sum(1 for c in ("switch_1", "switch_2", "switch_3") if st2.get(c) is True)
            entry.update({"done": True, "stage_after": stage2})
            kind = {"on1": "on", "on2": "on", "down": "down"}.get(action, "off")
            state["last_action"] = {"kind": kind, "at": now.isoformat(timespec="seconds"), "pause": action == "pause",
                                    "cap": reason.startswith(CAP_TAG), "win": reason.startswith(WIN_TAG)}
            state["set"] = {"stage": stage2, "at": now.isoformat(timespec="seconds")}
            state["last_stage"] = stage2
            state.pop("override", None) if action != "off3" else None
        elif mine is None:
            state["set"] = {"stage": stage, "at": now.isoformat(timespec="seconds")}
    except Exception as e:  # noqa: BLE001
        entry.update({"error": type(e).__name__, "code": getattr(e, "code", None),
                      "msg": str(getattr(e, "msg", e))[:200], "action": entry.get("action", "none")})
    state["log"] = (state["log"] + [entry])[-LOG_KEEP:]
    write_encrypted_json(OUT, state, pw)
    print(f"Kályha-szabályzó ({mode}): {entry.get('action', 'none')}" + (" · HIBA" if entry.get("error") else ""))
    return 1 if entry.get("error") else 0


if __name__ == "__main__":
    sys.exit(main())
