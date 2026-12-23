"""Egyszeri bojler-kapcsolási teszt (F27, X7 kör), a tulaj kifejezett kérésére, 2026.12.03.

Lépések (legfeljebb kb. 2,5 perc, a végén MINDIG visszaállít):
  1. leolvassa a 7-es kör (bojler) állapotát: online, BE/KI, mért teljesítmény;
  2. ha KI volt, bekapcsolja (ha már BE volt, nem kapcsol);
  3. 5 mp-enként olvas, és a mért teljesítményből igazolja, hogy fűt (>= 1000 W; a bojler kb. 1,8 kW);
  4. visszaállítja az eredeti állapotot (ha KI volt, kikapcsolja), két kapcsolás között legalább 3 mp
     (CLAUDE.md 9. fejezet: egyszerre egy eszköz, 3 mp szünet);
  5. visszaellenőrzi, hogy a végállapot egyezik-e az eredetivel;
  6. naplóz: a Supabase alert_log-ba (kind = 'test', csak a tulaj látja) és titkosítva a
     data/boiler_test.json.enc-be; a publikus Actions-logba csak OK/HIBA lépésenként, mérés nélkül.
Csak a bojlert kapcsolja; a kályhát soha.

BOILER_ACTION = "be" (a tulaj kérése, 2026.12.04-re: az első éles kapcsolás): csak bekapcsol, igazolja a
fűtést, és BEKAPCSOLVA HAGYJA (nincs visszaállítás). Ha már BE van, nem kapcsol.
Szabály (a tulaj, 2026.12.03): ugyanazon eszköz ki- és bekapcsolása (vagy be- és kikapcsolása) között
is mindig legalább 3 mp; a sűrű, ismételt kapcsolás árt a rendszernek, ezért egy futásban legfeljebb
két kapcsolás van (teszt: BE, majd KI; éles: csak BE).

A naptárhoz kötött módok (a tulaj kérése, 2026.12.04: a 12.07-i távozás és a 12.09-i érkezés közötti
üres napokra; mindegyik legfeljebb EGY kapcsolás):
  ki   = kikapcsol és KI marad, de csak ha mindkét naptár friss (calendars_fresh) és ma éjjelre nincs
         semmilyen esemény (foglalás vagy zárt nap, bármelyik naptárban); különben nem kapcsol;
  auto = ha ma éjjelre van esemény (ma érkező vagy bent lévő vendég) VAGY a naptár nem friss (a
         komfort az első), és a bojler KI, bekapcsolja; különben nem kapcsol;
  terv = csak olvas: a naptár következő 10 napja, a bojler és a kályha állapota a titkosított naplóba.
Cserépkályha (a tulaj kérése, 2026.12.07, egyszeri: "kapcsold ki a bojlert és a kályhát, amíg nem érkezik
vendég"): a ki és az auto mód üres éjszakán (friss naptár, ma éjjelre nincs esemény) a LUXION (P) BE álló
fokozatait is KI-kapcsolja, EGYENKÉNT (3, 2, 1 sorrendben), minden kapcsolás között legalább 3,5 mp,
a bojler kapcsolása után is; de ha a következő érkezés PREHEAT_H órán belül van, nem kapcsol le (felfűtés).
  kalyha_be = előfűtés az érkezés előtt (a tulaj kérése, 2026.12.07: "lassan fűt fel a lakás, már 8-án be
         kéne kapcsolni"): csak ha mindkét naptár friss és a következő érkezés PREHEAT_H órán belül van;
         legfeljebb STOVE_MAX (2) fokozat, egyenként (1, majd 2), 3,5 mp-re; a 3. fokozatot SOHA
         (a LUXION tartós 13 A-es terhelése a 9. fejezet szerint tűzveszélyes, kontaktor még nincs).
  kalyha_ki = a kályha BE álló fokozatait KI-kapcsolja a naptártól függetlenül (a tulaj kifejezett kérése,
         2026.12.11: túl meleg a nagy szoba, vendég bent); egyenként (3, 2, 1), 3,5 mp-re; a bojlerhez nem nyúl.
A publikus logba foglalási dátum nem kerül, csak a döntés (kapcsol / nem kapcsol).
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .bookings import BUDAPEST, calendars_fresh, night_of
from .crypto import password_from_env, write_encrypted_json
from .supa import SupabaseRest
from .tuya import TuyaClient

PINK = "X7"
HEAT_W = 1000.0
POLL_S, POLL_MAX_S = 5, 75
GAP_S = 3.5                    # két kapcsolás között legalább 3 mp
BOILER_LEAD_H = 3.0            # a bojler ennyi órával a 15:00-s bejelentkezés előtt kapcsol BE (a tulaj, 2026.12.13)
PREHEAT_H = 36                 # ennyi órán belüli érkezésnél jöhet előfűtés, és nem kapcsolunk le
STOVE_MAX = 2                  # távolról legfeljebb ennyi kályhafokozat (2 kW); a 3. soha
HARD_STOP_S = 150              # eddig a pontig mindenképp visszaállítunk
OUT = Path("data/boiler_test.json.enc")


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds")


def booking_view(sb, now: datetime) -> dict:
    """A naptár mára: friss-e mindkét naptár, és van-e ma éjjelre esemény (bármelyik forrás, bármilyen fajta)."""
    today = now.astimezone(BUDAPEST).date()
    rows = sb.select("bookings", "source,kind,start_date,end_date",
                     end_date=f"gte.{(today - timedelta(days=1)).isoformat()}", order="start_date.asc", limit="200")
    # a tulaj szerint nem valódi vendég (a kályha-szabályzó "ures" jelölése, edge_state "stove".ignore)
    ign = ignored_stays(sb)
    rows = [r for r in rows if f"{r['source']}:{r['start_date']}:{r['end_date']}" not in ign]
    horizon = (today + timedelta(days=10)).isoformat()
    arr = None                     # óra a következő érkezésig (érkezés 15:00 budapesti idő)
    for r in rows:
        d0 = datetime.fromisoformat(r["start_date"])
        t = datetime(d0.year, d0.month, d0.day, 15, tzinfo=BUDAPEST)
        h = (t - now).total_seconds() / 3600
        if h > -6 and (arr is None or h < arr):
            arr = h
    return {"today": today.isoformat(), "fresh": calendars_fresh(sb, now),
            "arrival_h": None if arr is None else round(arr, 1),
            "tonight": night_of(rows, today) is not None,
            # ma érkező vendég: hány óra a 15:00-s bejelentkezésig (None, ha ma nincs érkezés)
            "arrive_today_h": next((round((datetime(today.year, today.month, today.day, 15, tzinfo=BUDAPEST)
                                           - now).total_seconds() / 3600, 1)
                                    for r in rows if r["start_date"] == today.isoformat()), None),
            "next10": [{k: r[k] for k in ("source", "kind", "start_date", "end_date")}
                       for r in rows if r["start_date"] <= horizon]}


def ignored_stays(sb) -> set[str]:
    """A tulaj által nem valódi vendégnek jelölt foglalások kulcsai (forrás:érkezés:távozás)."""
    try:
        rows = sb.select("edge_state", "value", key="eq.stove")
    except Exception:  # noqa: BLE001 - hiányzó tábla vagy hálózati hiba: nincs jelölés
        return set()
    return set(((rows[0].get("value") or {}).get("ignore") or {}).keys()) if rows else set()


def edge_stove_live(sb) -> bool:
    """Igaz, ha a Supabase-es kályha-szabályzó éles módban fut (edge_state "stove_mode" = dontes)."""
    try:
        rows = sb.select("edge_state", "value", key="eq.stove_mode")
    except Exception:  # noqa: BLE001 - hiányzó tábla vagy hálózati hiba: óvatosan "élesnek" vesszük
        return True
    return bool(rows) and (rows[0].get("value") or {}).get("mode") == "dontes"


def calendar_mode(action: str) -> int:
    """ki / auto / terv: legfeljebb egy kapcsolás, a naptár alapján (lásd a modul leírását)."""
    t0 = time.time()
    now = datetime.now(timezone.utc)
    sb = SupabaseRest.from_env()
    tc = TuyaClient.from_env()
    pw = password_from_env()
    log: dict = {"start": iso(t0), "pink": PINK, "action": action, "steps": []}

    def step(name: str, ok: bool, **data):
        log["steps"].append({"t": iso(time.time()), "step": name, "ok": ok, **data})
        print(f"{name}: {'OK' if ok else 'HIBA'}")

    dev = (sb.select("devices", "pink,tuya_device_id,meta", pink=f"eq.{PINK}") or [None])[0]
    if not dev or not dev.get("tuya_device_id"):
        print("HIBA: a bojler köre nincs párosítva. Semmi nem történt.")
        return 1
    did = dev["tuya_device_id"]
    sc = ((dev.get("meta") or {}).get("cur_power") or {}).get("scale")
    scale = 10 ** (1 if sc is None else int(sc))

    def read() -> dict:
        info = tc.get(f"/v1.0/iot-03/devices/{did}") or {}
        st = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{did}/status") or []}
        w = st.get("cur_power")
        return {"t": iso(time.time()), "online": info.get("online"), "switch": st.get("switch"),
                "w": (w / scale) if isinstance(w, (int, float)) and not isinstance(w, bool) else None}

    stove = (sb.select("devices", "pink,tuya_device_id", pink="eq.P") or [None])[0]
    sid = (stove or {}).get("tuya_device_id")
    last_cmd = [0.0]

    def send(dev_id: str, code: str, value: bool) -> None:
        wait = GAP_S - (time.time() - last_cmd[0])     # bármely két kapcsolás között legalább 3,5 mp
        if wait > 0:
            time.sleep(wait)
        tc.request("POST", f"/v1.0/iot-03/devices/{dev_id}/commands",
                   body={"commands": [{"code": code, "value": value}]})
        last_cmd[0] = time.time()

    def read_stove() -> dict:
        info = tc.get(f"/v1.0/iot-03/devices/{sid}") or {}
        st = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{sid}/status") or []}
        return {"t": iso(time.time()), "online": info.get("online"),
                "on": {c: st.get(c) for c in ("switch_1", "switch_2", "switch_3") if c in st}}

    decision, want = "nem kapcsol", None
    try:
        bv = booking_view(sb, now)
        log["calendar"] = bv
        step("1. Naptár", True)
        s = read()
        log["original"] = s
        ok = s["online"] is not False and s["switch"] is not None
        step("2. Bojler állapota", ok)
        if action in ("kalyha_be", "kalyha_ki"):
            decision = "nem kapcsol (kályha mód, a bojlerhez nem nyúl)"
        elif not ok:
            decision = "nem kapcsol (offline vagy nincs kapcsoló-adat)"
        elif action == "ki":
            if not bv["fresh"]:
                decision = "nem kapcsol (a naptár nem friss, a védőszabály szerint nem kapcsolok le)"
            elif bv["tonight"]:
                decision = "nem kapcsol (ma éjjelre foglalás vagy zárt nap van)"
            elif s["switch"] is False:
                decision = "nem kapcsol (már KI volt)"
            else:
                want = False
        elif action == "auto":
            # a tulaj (2026.12.13): elég 3 órával a bejelentkezés előtt BE (a vendég nem rögtön zuhanyozik);
            # ha a vendég már bent van (nem ma érkezik), vagy a naptár nem friss: BE
            ah = bv.get("arrive_today_h")
            early = bv["tonight"] and ah is not None and ah > BOILER_LEAD_H
            need = (bv["tonight"] and not early) or not bv["fresh"]
            if early and bv["fresh"]:
                decision = f"nem kapcsol még (ma {ah:.1f} óra múlva érkezik, {BOILER_LEAD_H:.0f} órával előtte BE)"
            elif not need:
                decision = "nem kapcsol (ma éjjelre nincs esemény, a naptár friss)"
            elif s["switch"] is True:
                decision = "nem kapcsol (már BE van)"
            else:
                want = True
                log["why"] = "ma éjjelre esemény van" if bv["tonight"] else "a naptár nem friss (komfort az első)"
        else:
            decision = "csak olvasás"
        if want is not None:
            send(did, "switch", want)
            decision = "BEKAPCSOLVA" if want else "KIKAPCSOLVA"
            step("3. Kapcsolás (" + ("BE" if want else "KI") + ")", True)
            final, good = None, False
            for _ in range(6):            # csak olvas, nem kapcsol újra
                time.sleep(4)
                final = read()
                if final["switch"] == want:
                    good = True
                    break
            log["final"] = final
            step("4. Visszaellenőrzés", good)
        # cserépkályha: üres éjszakán csak KI, fokozatonként, egyenként
        if sid:
            k = read_stove()
            log["stove_original"] = k
            empty = bv["fresh"] and not bv["tonight"]
            soon = bv.get("arrival_h") is not None and bv["arrival_h"] <= PREHEAT_H
            on = [c for c in ("switch_3", "switch_2", "switch_1") if k["on"].get(c) is True]
            if action == "terv":
                log["stove_decision"] = "csak olvasás"
            elif edge_stove_live(sb):
                # 2026.12.19 óta a kályhát a Supabase-es szabályzó ("stove" függvény) viszi: ide nem nyúlunk,
                # különben az a saját beállításától eltérő állást kézi beavatkozásnak venné
                log["stove_decision"] = "nem kapcsol (a kályhát a Supabase-es szabályzó viszi)"
            elif action == "kalyha_be":
                n = max(1, min(STOVE_MAX, int(os.environ.get("STOVE_STAGES") or STOVE_MAX)))
                todo = [c for c in ("switch_1", "switch_2")[:n] if k["on"].get(c) is not True]
                if not bv["fresh"] or not soon:
                    log["stove_decision"] = "nem kapcsol (nincs érkezés 36 órán belül, vagy a naptár nem friss)"
                elif k["online"] is False or not k["on"]:
                    log["stove_decision"] = "nem kapcsol (offline vagy nincs kapcsoló-adat)"
                    step("5. Kályha állapota", False)
                elif not todo:
                    log["stove_decision"] = f"nem kapcsol (már BE: {n} fokozat)"
                else:
                    for c in todo:
                        send(sid, c, True)
                        step(f"5. Kályha {c[-1]}. fokozat BE", True)
                    kf, good = None, False
                    for _ in range(5):        # csak olvas, nem kapcsol újra
                        time.sleep(4)
                        kf = read_stove()
                        if all(kf["on"].get(c) is True for c in ("switch_1", "switch_2")[:n]):
                            good = True
                            break
                    log["stove_final"] = kf
                    step("6. Kályha visszaellenőrzés (kapcsoló)", good)
                    x5 = (sb.select("devices", "pink,tuya_device_id", pink="eq.X5") or [None])[0]
                    if x5 and x5.get("tuya_device_id"):      # a mérés kb. 30 mp késéssel jön
                        w = None
                        for _ in range(8):
                            time.sleep(8)
                            st = {s["code"]: s.get("value") for s in
                                  tc.get(f"/v1.0/iot-03/devices/{x5['tuya_device_id']}/status") or []}
                            w = st.get("cur_power")
                            w = w / 10 if isinstance(w, (int, float)) and not isinstance(w, bool) else None
                            if w is not None and w >= 900 * n - 300:
                                break
                        log["stove_w"] = w
                        log["stove_heating"] = w is not None and w >= 900 * n - 300
                    log["stove_decision"] = f"BEKAPCSOLVA ({n} fokozat, {n} kW)"
            elif action != "kalyha_ki" and soon:
                log["stove_decision"] = "nem kapcsol (érkezés 36 órán belül: előfűtés)"
            elif action != "kalyha_ki" and not empty:
                log["stove_decision"] = "nem kapcsol (ma éjjelre esemény van, vagy a naptár nem friss)"
            elif k["online"] is False or not k["on"]:
                log["stove_decision"] = "nem kapcsol (offline vagy nincs kapcsoló-adat)"
                step("5. Kályha állapota", False)
            elif not on:
                log["stove_decision"] = "nem kapcsol (már minden fokozat KI)"
            else:
                for c in on:
                    send(sid, c, False)
                    step(f"5. Kályha {c[-1]}. fokozat KI", True)
                kf, good = None, False
                for _ in range(5):        # csak olvas, nem kapcsol újra
                    time.sleep(4)
                    kf = read_stove()
                    if not any(v is True for v in kf["on"].values()):
                        good = True
                        break
                log["stove_final"] = kf
                log["stove_decision"] = f"KIKAPCSOLVA ({len(on)} fokozat)"
                step("6. Kályha visszaellenőrzés", good)
            print(f"Kályha: {log['stove_decision'].split(' (')[0]}")
        elif action != "terv":
            log["stove_decision"] = "nem kapcsol (a kályhakapcsoló nincs párosítva)"
    except Exception as e:
        # A kód és az üzenet csak a titkosított naplóba kerül, a publikus logba nem.
        step("Hiba", False, error=type(e).__name__,
             code=getattr(e, "code", None), msg=str(getattr(e, "msg", ""))[:200])
    print(f"Döntés: {decision.split(' (')[0]}")
    log["decision"] = decision
    log["end"] = iso(time.time())
    log["seconds"] = round(time.time() - t0)
    try:
        write_encrypted_json(OUT, log, pw)
    except Exception as e:
        print(f"Titkosított napló: HIBA ({type(e).__name__})")
    if action != "terv":
        try:
            sb.insert("alert_log", [{"rule_key": f"boiler_{action}", "kind": "test", "channels": "teszt",
                                     "text": f"F27 bojler ({action}): {decision}; kályha: {log.get('stove_decision', '-')}."[:1000], "ts": iso(time.time())}])
        except Exception as e:
            print(f"Napló az alert_log-ban: HIBA ({type(e).__name__})")
    return 0 if all(x["ok"] for x in log["steps"]) else 1


def main() -> int:
    action = (os.environ.get("BOILER_ACTION") or "teszt").strip().lower()
    if action == "terv":
        return calendar_mode(action)
    if (os.environ.get("BOILER_TEST_CONFIRM") or "").strip().upper() != "IGEN":
        print("Nincs megerősítve (confirm = IGEN kell). Semmi nem történt.")
        return 1
    if action in ("ki", "auto", "kalyha_be", "kalyha_ki"):
        return calendar_mode(action)
    keep_on = action == "be"
    t0 = time.time()
    sb = SupabaseRest.from_env()
    tc = TuyaClient.from_env()
    pw = password_from_env()
    dev = (sb.select("devices", "pink,tuya_device_id,meta", pink=f"eq.{PINK}") or [None])[0]
    if not dev or not dev.get("tuya_device_id"):
        print("HIBA: a bojler köre nincs párosítva. Semmi nem történt.")
        return 1
    did = dev["tuya_device_id"]
    sc = ((dev.get("meta") or {}).get("cur_power") or {}).get("scale")
    scale = 10 ** (1 if sc is None else int(sc))
    log: dict = {"start": iso(t0), "pink": PINK, "action": action, "steps": [], "samples": []}
    last_cmd = [0.0]

    def step(name: str, ok: bool, **data):
        log["steps"].append({"t": iso(time.time()), "step": name, "ok": ok, **data})
        print(f"{name}: {'OK' if ok else 'HIBA'}")

    def read() -> dict:
        info = tc.get(f"/v1.0/iot-03/devices/{did}") or {}
        st = {s["code"]: s.get("value") for s in tc.get(f"/v1.0/iot-03/devices/{did}/status") or []}
        w = st.get("cur_power")
        return {"t": iso(time.time()), "online": info.get("online"), "switch": st.get("switch"),
                "w": (w / scale) if isinstance(w, (int, float)) and not isinstance(w, bool) else None}

    def cmd(on: bool) -> None:
        wait = GAP_S - (time.time() - last_cmd[0])
        if wait > 0:
            time.sleep(wait)
        tc.request("POST", f"/v1.0/iot-03/devices/{did}/commands", body={"commands": [{"code": "switch", "value": on}]})
        last_cmd[0] = time.time()

    orig = None
    switched_on = False
    try:
        s = read()
        log["original"] = s
        orig = s["switch"]
        if s["online"] is False or orig is None:
            step("1. Eredeti állapot leolvasása", False, note="offline vagy nincs kapcsoló-adat; nem kapcsolok")
            return 1
        step("1. Eredeti állapot leolvasása", True, state=s)
        print(f"   Eredetileg: {'BE' if orig else 'KI'}")
        if orig:
            step("2. Bekapcsolás", True, note="már BE volt, nem kapcsoltam")
        else:
            cmd(True)
            switched_on = True
            step("2. Bekapcsolás", True)
        heating = False
        end = min(time.time() + POLL_MAX_S, t0 + HARD_STOP_S - 25)
        while time.time() < end:
            time.sleep(POLL_S)
            x = read()
            log["samples"].append(x)
            if x["switch"] is True and x["w"] is not None and x["w"] >= HEAT_W:
                heating = True
                break
        log["heating"] = heating
        step("3. Fűtés igazolása a mért teljesítményből", heating,
             note=None if heating else "nem jött 1000 W feletti mérés (lehet: a víz már meleg, vagy a mérés késik)")
    except Exception as e:      # bármi történik, a visszaállítás alább fut
        step("Hiba a teszt közben", False, error=type(e).__name__)
    finally:
        try:
            if keep_on:
                step("4. Bekapcsolva marad (éles mód, nincs visszaállítás)", True)
            elif switched_on:
                cmd(False)
                step("4. Visszaállítás (KI)", True)
            elif orig is not None:
                step("4. Visszaállítás", True, note="eredetileg BE volt, nincs teendő")
            # 5. visszaellenőrzés: teszt módban a végállapot = az eredeti; éles módban BE
            want = True if keep_on else orig
            final, ok = None, orig is None and not keep_on
            for _ in range(6):
                time.sleep(3)
                final = read()
                if want is not None and final["switch"] == want:
                    ok = True
                    break
            log["final"] = final
            step("5. Visszaellenőrzés (a végállapot = " + ("BE)" if keep_on else "az eredeti)"), ok)
            if not ok and switched_on and not keep_on:   # még egy próba a kikapcsolásra
                cmd(False)
                time.sleep(4)
                final = read()
                log["final_retry"] = final
                step("5b. Ismételt kikapcsolás és ellenőrzés", final["switch"] is False)
        except Exception as e:
            step("Visszaállítási hiba", False, error=type(e).__name__)
        log["end"] = iso(time.time())
        log["seconds"] = round(time.time() - t0)
        print(f"Időtartam: {log['seconds']} mp")
        try:
            write_encrypted_json(OUT, log, pw)
        except Exception as e:
            print(f"Titkosított napló: HIBA ({type(e).__name__})")
        try:
            ok_all = all(x["ok"] for x in log["steps"])
            maxw = max([x["w"] for x in log["samples"] if x.get("w") is not None] or [0])
            text = (f"F27 bojler-{'BEKAPCSOLÁS (éles)' if keep_on else 'teszt'} ({log['seconds']} mp): eredetileg {'BE' if orig else 'KI' if orig is False else '?'}, "
                    f"fűtés igazolva: {'igen' if log.get('heating') else 'nem'} (max {round(maxw)} W), "
                    f"végállapot: {'BE' if (log.get('final') or {}).get('switch') else 'KI'}; "
                    f"{'minden lépés rendben' if ok_all else 'volt hibás lépés'}.")
            sb.insert("alert_log", [{"rule_key": "boiler_on" if keep_on else "boiler_test", "kind": "test", "text": text[:1000],
                                     "channels": "teszt", "ts": iso(time.time())}])
            print("Napló az alert_log-ban: OK")
        except Exception as e:
            print(f"Napló az alert_log-ban: HIBA ({type(e).__name__})")
    return 0 if all(x["ok"] for x in log["steps"]) else 1


if __name__ == "__main__":
    sys.exit(main())
