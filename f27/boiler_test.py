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
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from .crypto import password_from_env, write_encrypted_json
from .supa import SupabaseRest
from .tuya import TuyaClient

PINK = "X7"
HEAT_W = 1000.0
POLL_S, POLL_MAX_S = 5, 75
GAP_S = 3.5                    # két kapcsolás között legalább 3 mp
HARD_STOP_S = 150              # eddig a pontig mindenképp visszaállítunk
OUT = Path("data/boiler_test.json.enc")


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="seconds")


def main() -> int:
    if (os.environ.get("BOILER_TEST_CONFIRM") or "").strip().upper() != "IGEN":
        print("Nincs megerősítve (confirm = IGEN kell). Semmi nem történt.")
        return 1
    action = (os.environ.get("BOILER_ACTION") or "teszt").strip().lower()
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
