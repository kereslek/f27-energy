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
    este/nappal 21,5-22,5 °C, éjjel (22-06) 20,5-21,5 °C.
  * KI, ha a várható hőfok a sáv teteje + 0,3 fölött van és a kályhatest legalább 30 °C (van tartalék),
    vagy a szoba már most a sáv teteje + 0,8 fölött van.
  * BE (1 kW), ha a várható hőfok a sáv alja alatt van, vagy a kályhatest kiürült (<= 27 °C) és a
    szoba nincs a sáv teteje fölött.
  * Kímélés: KI után legalább 3 óra, BE után legalább 4 óra; 24 óra alatt legfeljebb 4 kapcsolási művelet.
  * Nyitott ablak mellett nem kapcsol BE (takarítás, szellőztetés).
  * Kézi beavatkozás (a tulaj döntése): ha a kapcsoló állása eltér attól, amit mi hagytunk, azt valaki
    kézzel állította; legalább 4 óráig nem nyúlunk hozzá, ugyanannál a vendégnél utána is csak akkor,
    ha a hőfok egyértelműen indokolja (BE-kapcsolás után: csak 23,5 °C fölött KI; KI-kapcsolás után:
    csak 20 °C alatt BE). A beavatkozás hőfokát vendégenként (foglalásonként) feljegyezzük: tanulunk.
  * Távozás előtti levezetés (wind-down): ha holnap vagy ma van kijelentkezés (10:00), a kályha
    lead_h(kint) órával előtte KI-megy, és onnan a kijelentkezésig nem kapcsol BE (csak 19,5 °C alatt).
  * Üres lakás (friss naptár, nincs bent vendég, és 12 órán belül nincs érkezés): KI (17 °C alatt BE).
    Előfűtés: kb. 12 órával az érkezés előtt (a tulaj, 2026.12.13), a 4 órás ellenőrzés miatt a
    következő körig hátralévő idő felével korábban is indulhat.
"""

from __future__ import annotations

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
MIN_OFF_H, MIN_ON_H = 3.0, 4.0
MAX_ACTIONS_24H = 4
OVERRIDE_H = 4.0
STAGE3_H = 3.0
WINDOWS = ("7", "8", "9", "10")
LOG_KEEP = 2000
CHECK_GAP_H = 4.0                # a munkamenet ellenőrzései kb. 4 óránként futnak
# Éjszakai szünet (a tulaj, 2026.12.18): a feltöltött kályha (a 3-as hőmérő legalább PAUSE_T3) órákig ad
# meleget, a hatás 3-5 óra késéssel jön. Az esti körben (21-01 óra) KI, ha a nagy szoba már legalább a
# szünet alsó határán van; a hajnali kör a reggeli (nappali) sávhoz méri, és visszakapcsol, ha kell.
PAUSE_HOURS = (21, 22, 23, 0)    # az esti kör (22:52) helyi órája
PAUSE_T3 = 29.0                  # a kályhatest legalább ennyi: van tárolt hő
PAUSE_MIN_C = 20.5               # a nagy szoba legalább ennyi (fagyos éjszakán +0,5)
PAUSE_NO_BELOW = -5.0            # ennél hidegebb előrejelzésnél nincs szünet
CHARGED_T3 = 31.0                # nappal: feltöltött kályha és emelkedő szoba esetén már a sáv teteje előtt KI


def band(t: datetime) -> tuple[float, float]:
    """Célsáv a nagy szobára az adott (budapesti) időpontra."""
    h = t.astimezone(BUDAPEST).hour
    return (20.5, 21.5) if h >= 22 or h < 6 else (21.5, 22.5)


def lead_h(t_out: float | None) -> float:
    """Hány órával a kijelentkezés előtt menjen KI a kályha (wind-down). Enyhe időben korábban, hidegben
    később, mert a lakás gyorsabban hűl. Első közelítés (2026.12.11): 6 + 0,25 * kint, 5 és 9 óra között."""
    t = 3.0 if t_out is None else t_out
    return max(5.0, min(9.0, 6.0 + 0.25 * t))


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


def keep_started(rows: list[dict], known: dict, today: str) -> list[dict]:
    """A kijelentkezés napján a Booking-export már egyáltalán nem mutatja a foglalást (nincs benne
    éjszaka). A már megkezdett, megjegyzett foglalást ezért a távozás napjáig bent tartjuk. Csak a
    megkezdettet: a még meg nem kezdett, lemondott foglalás nem jön vissza."""
    have = {f"{r.get('source')}:{r['end_date']}" for r in rows}
    out = list(rows)
    for k, start in known.items():
        src, end = k.rsplit(":", 1)
        if k not in have and start < today <= end:
            out.append({"source": src, "kind": "kept", "start_date": start, "end_date": end})
    return out


def merge_stays(rows: list[dict], known: dict) -> list[dict]:
    """A Booking-export a már letöltött éjszakákat elhagyja (az érkezés napja előre csúszik). A forrás és a
    távozás napja szerint a valaha látott legkorábbi érkezést tartjuk meg, így a bent lévő vendég azonos marad."""
    out = []
    for r in rows:
        k = f"{r.get('source')}:{r['end_date']}"
        first = known.get(k)
        if first and first < r["start_date"]:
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
    return out


def decide(ctx: dict) -> tuple[str, str]:
    """A döntés tiszta függvényként (tesztelhető). Visszaad: (action, reason); action:
    'none' | 'on1' | 'off' | 'off3' | 'down' (2-3 fokozatról vissza 1-esre). ctx kulcsai: now, t2, tr2, t3, stage, s3_on, windows_open,
    fresh, guest_key, checkout, next_arrival, t_out_min, last_action (dict: kind, at),
    actions_24h, override (dict: kind 'on'|'off', at, guest_key) vagy None."""
    now = ctx["now"]
    t2, tr, t3 = ctx.get("t2"), ctx.get("tr2"), ctx.get("t3")
    stage = ctx.get("stage") or 0
    on = stage > 0
    if t2 is None:
        return "none", "nincs friss nagyszoba-hőfok, nem döntök"
    lo, hi = band(now + timedelta(hours=5))
    pred = t2 + max(-0.4, min(0.4, tr or 0.0)) * 3
    ov = ctx.get("override")
    last = ctx.get("last_action") or {}
    since_last = (now - last["at"]).total_seconds() / 3600 if last.get("at") else 99
    capped = (ctx.get("actions_24h") or 0) >= MAX_ACTIONS_24H

    # 1. kézi beavatkozás tisztelete
    if ov and ov.get("guest_key") == ctx.get("guest_key"):
        age = (now - ov["at"]).total_seconds() / 3600
        if ov["kind"] == "on":
            if ctx.get("s3_on") and age >= STAGE3_H and t2 >= lo and not capped:
                return "off3", f"a vendég 3 fokozatra tette {age:.1f} órája; a 3. fokozat lejjebb (a szoba {t2:.1f} °C)"
            if age < OVERRIDE_H:
                return "none", f"a vendég kézzel BE-kapcsolta {age:.1f} órája: 4 óráig nem nyúlok hozzá"
            if on and t2 < 23.5:
                return "none", f"a vendég kérte a fűtést; {t2:.1f} °C még nem indokolja a lekapcsolást (23,5 °C fölött igen)"
        elif ov["kind"] == "off":
            if age < OVERRIDE_H:
                return "none", f"a vendég kézzel KI-kapcsolta {age:.1f} órája: 4 óráig nem nyúlok hozzá"
            if not on and t2 >= 20.0:
                return "none", f"a vendég nem kért fűtést; {t2:.1f} °C mellett nem kapcsolom vissza (20 °C alatt igen)"

    if capped:
        return "none", f"24 órán belül már {ctx.get('actions_24h')} kapcsolás volt, kímélem a kapcsolót"

    # 2. üres lakás
    if ctx.get("fresh") and not ctx.get("guest_key"):
        na = ctx.get("next_arrival")
        if na is None or (na - now).total_seconds() / 3600 > PREHEAT_H + ctx.get("check_gap_h", 4.0) / 2:
            if on:
                return "off", f"üres lakás, {PREHEAT_H} órán belül nincs érkezés"
            if t2 < 17.0:
                return "on1", f"üres lakás, de {t2:.1f} °C: fagyvédő temperálás"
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
            if on and since_last >= 1:
                return "off", f"levezetés: kijelentkezés {co.astimezone(BUDAPEST):%H:%M}, {lh:.1f} órával előtte KI (kint min. {ctx.get('t_out_min')})"
            if not on and t2 < 19.5:
                return "on1", f"levezetés közben {t2:.1f} °C, túl hideg: BE"
            return "none", f"levezetés: kijelentkezésig KI marad ({co.astimezone(BUDAPEST):%H:%M})"

    # 4. érkezés előtti előfűtés: csak ha hideg a lakás; cél a fogadáskor 20,5-21,5 °C a nagy szobában
    arr = ctx.get("arrival") or (None if ctx.get("guest_key") else ctx.get("next_arrival"))
    if arr is not None and now < arr and (arr - now).total_seconds() / 3600 <= PREHEAT_H + ctx.get("check_gap_h", 4.0) / 2:
        lo, hi = ARRIVAL_BAND
        h = (arr - now).total_seconds() / 3600
        # várható hőfok az érkezéskor: a mostani trend szerint, de a gáz miatt kb. 19 °C alá nem hűl
        p_arr = t2 + max(-0.3, min(0.3, tr or 0.0)) * h
        if t2 >= EMPTY_FLOOR_C:
            p_arr = max(p_arr, EMPTY_FLOOR_C)
        when = arr.astimezone(BUDAPEST).strftime("%H:%M")
        if on:
            if stage >= 2 and since_last >= 1 and not ctx.get("s3_on") and (pred >= (lo + hi) / 2 or t2 >= lo + 0.3):
                return "down", f"érkezés {when}: {stage} fokozat, most {t2:.1f} °C, cél {lo}-{hi}: vissza 1-esre"
            if last.get("kind") == "on" and since_last < MIN_ON_H:
                return "none", f"érkezés {when}: előfűtés {since_last:.1f} órája, legalább {MIN_ON_H:.0f} óráig marad"
            if (pred >= hi + 0.3 and p_arr >= hi) or t2 >= hi + 0.5:
                return "off", f"érkezés {when}: most {t2:.1f}, várható {pred:.1f} °C, cél {lo}-{hi}: elég meleg, KI"
            return "none", f"érkezés {when}: előfűtés BE marad (most {t2:.1f}, cél {lo}-{hi})"
        if last.get("kind") == "off" and since_last < MIN_OFF_H:
            return "none", f"érkezés {when}: KI {since_last:.1f} órája, legalább {MIN_OFF_H:.0f} óráig marad"
        if ctx.get("windows_open"):
            return "none", f"érkezés {when}: nyitott ablak, most nem kapcsolok BE"
        if p_arr < lo:
            return "on1", f"érkezés {when}: most {t2:.1f} °C, érkezéskor kb. {p_arr:.1f} lenne, cél {lo}-{hi}: előfűtés 1-es fokozattal"
        return "none", f"érkezés {when}: most {t2:.1f} °C, érkezéskor kb. {p_arr:.1f}, cél {lo}-{hi}: nem kell előfűtés"

    # 5. termosztát előrejelzéssel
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
        # éjszakai szünet: az esti körben KI, ha van tárolt hő és a szoba elég meleg; hajnalban újra dönt
        tmin = ctx.get("t_out_min")
        if stage == 1 and now.astimezone(BUDAPEST).hour in PAUSE_HOURS and t3 is not None and t3 >= PAUSE_T3 \
                and (tmin is None or tmin > PAUSE_NO_BELOW):
            need = PAUSE_MIN_C + (0.5 if tmin is not None and tmin < 0 else 0.0)
            if t2 >= need:
                return "off", f"éjszakai szünet: kályha mögött {t3:.1f} °C (tárolt hő), nagy szoba {t2:.1f} °C, kint min. {tmin}: KI, hajnalban újra döntök"
        return "none", f"BE marad: most {t2:.1f}, várható {pred:.1f}, sáv {lo}-{hi}"
    if last.get("kind") == "off" and since_last < MIN_OFF_H:
        return "none", f"KI {since_last:.1f} órája, legalább {MIN_OFF_H:.0f} óráig marad"
    if ctx.get("windows_open"):
        return "none", "nyitott ablak: most nem kapcsolok BE"
    if pred <= lo or (t3 is not None and t3 <= 27 and t2 <= hi):
        return "on1", f"várható {pred:.1f} °C 3 óra múlva (most {t2:.1f}), sáv {lo}-{hi}, kályha mögött {t3}"
    return "none", f"KI marad: most {t2:.1f}, várható {pred:.1f}, sáv {lo}-{hi}"


def main() -> int:
    mode = (os.environ.get("STOVE_MODE") or "dontes").strip().lower()
    if mode not in ("dontes", "szaraz", "be2"):
        print("Ismeretlen mód.")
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
        wx = sb.select("weather_hourly", "ts,temp", ts=f"gte.{(now - timedelta(hours=1)).isoformat()}",
                       order="ts.asc", limit="24")
        temps = [w["temp"] for w in wx if w.get("temp") is not None]
        rows = sb.select("bookings", "source,kind,start_date,end_date",
                         end_date=f"gte.{(now.astimezone(BUDAPEST).date() - timedelta(days=1)).isoformat()}",
                         order="start_date.asc", limit="200")
        known = state.setdefault("stays", {})
        if not known:                      # első futás: a korábbi naplóból (vendég-kulcsok)
            for e in state.get("log", []):
                gk = (e.get("guest_key") or "").split(":")
                if len(gk) == 3 and (f"{gk[0]}:{gk[2]}" not in known or gk[1] < known[f"{gk[0]}:{gk[2]}"]):
                    known[f"{gk[0]}:{gk[2]}"] = gk[1]
        rows = merge_stays(rows, known)
        rows = keep_started(rows, known, now.astimezone(BUDAPEST).date().isoformat())
        cut = (now.astimezone(BUDAPEST).date() - timedelta(days=14)).isoformat()
        for k in [k for k in known if k.split(":")[-1] < cut]:
            known.pop(k)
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
        # kézi beavatkozás: a mi utolsó beállításunkhoz képest
        mine = state.get("set")
        ov = state.get("override")
        if mine is not None and mine.get("stage") != stage and (not ov or ov.get("stage") != stage):
            kind = "on" if stage > mine.get("stage", 0) else "off"
            ov = {"kind": kind, "at": now.isoformat(timespec="seconds"), "stage": stage, "from": mine.get("stage"),
                  "t2": t2, "guest_key": stay["guest_key"]}
            state["override"] = ov
            g = state["guests"].setdefault(stay["guest_key"] or "?", {"on_at": [], "off_at": []})
            g["on_at" if kind == "on" else "off_at"].append({"t": ov["at"], "t2": t2, "stage": stage})
            entry["override_detected"] = ov
        if ov and ov.get("guest_key") != stay["guest_key"]:
            state.pop("override", None)
            ov = None
        last = state.get("last_action")
        acts = [e for e in state["log"] if e.get("action") not in (None, "none") and e.get("done")
                and now - datetime.fromisoformat(e["t"]) < timedelta(hours=24)]
        ctx = {"now": now, "t2": t2, "tr2": trend(pts, now), "t3": tval("3"), "t1": tval("1"), "t4": tval("4"), "t12": tval("12"), "t13": tval("13"),
               "stage": stage, "s3_on": sw.get("switch_3") is True, "w": w,
               "windows_open": any(v is True for v in win.values()), "fresh": fresh,
               "guest_key": stay["guest_key"], "checkout": stay["checkout"], "next_arrival": stay["next_arrival"],
               "arrival": stay.get("arrival"),
               "t_out_now": temps[0] if temps else None, "check_gap_h": CHECK_GAP_H,
               "t_out_min": min(temps[:12]) if temps else None,
               "last_action": {"kind": last["kind"], "at": datetime.fromisoformat(last["at"])} if last else None,
               "actions_24h": len(acts),
               "override": dict(ov, at=datetime.fromisoformat(ov["at"])) if ov else None}
        if mode == "be2":
            # a tulaj kérése: 2 fokozat (a Switch 1 mellé a Switch 2); a szabályzó ezt a saját állításának veszi
            action, reason = ("on2", "a tulaj kérése: 2 fokozat") if stage < 2 else ("none", "már legalább 2 fokozaton")
        else:
            action, reason = decide(ctx)
        entry.update({k: (v.isoformat(timespec="seconds") if isinstance(v, datetime) else v)
                      for k, v in ctx.items() if k not in ("now", "last_action", "override")})
        entry.update({"switches": sw, "windows": win, "action": action, "reason": reason, "done": False})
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
                     "off": [(c, False) for c in ("switch_3", "switch_2", "switch_1") if sw.get(c) is True]}[action]
            for i, (c, v) in enumerate(codes):
                if i:
                    time.sleep(GAP_S)
                tc.request("POST", f"/v1.0/iot-03/devices/{pid}/commands", body={"commands": [{"code": c, "value": v}]})
            time.sleep(5)
            st2 = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{pid}/status") or []}
            stage2 = sum(1 for c in ("switch_1", "switch_2", "switch_3") if st2.get(c) is True)
            entry.update({"done": True, "stage_after": stage2})
            kind = {"on1": "on", "on2": "on", "down": "down"}.get(action, "off")
            state["last_action"] = {"kind": kind, "at": now.isoformat(timespec="seconds")}
            state["set"] = {"stage": stage2, "at": now.isoformat(timespec="seconds")}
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
