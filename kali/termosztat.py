#!/usr/bin/env python3
"""Computherm E400RF (O2B) <-> dashboard, az otthoni Kali gépről, percenként (systemd időzítő, kali/telepit.sh).

A helyi hálózaton kiolvassa a termosztátot (Hysen / Broadlink protokoll, UDP), és a Supabase heat_push() függvényének
küldi. Ha a dashboardon valaki megerősítve új hőfokot kért, azt a válaszban kapja meg, és beállítja: csak a hőfokot,
16 és 24 °C között. Mást (ki-be kapcsolás, heti program, zár) soha nem állít.
Beállítás: config.json ugyanebben a mappában (url, key, token); a token csak ezen a gépen van meg.
"""
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

CFG = Path(__file__).resolve().parent / "config.json"
T_MIN, T_MAX = 16.0, 24.0


def connect():
    import broadlink
    for wait in (5, 10):
        found = [d for d in broadlink.discover(timeout=wait) if d.type == "HYS"]
        if found:
            found[0].auth()
            return found[0]
    raise RuntimeError("nem találom a termosztátot a hálózaton")


def payload(s: dict) -> dict:
    return {"room_c": float(s["room_temp"]), "set_c": float(s["thermostat_temp"]), "heat": bool(s["active"]),
            "power": bool(s["power"]), "auto": bool(s["auto_mode"])}


def send(cfg: dict, p: dict, ack: dict | None = None, opener=urllib.request.urlopen) -> dict:
    req = urllib.request.Request(cfg["url"].rstrip("/") + "/rest/v1/rpc/heat_push", method="POST",
                                 data=json.dumps({"p_key": cfg["token"], "p": p, "p_ack": ack}).encode(),
                                 headers={"apikey": cfg["key"], "Content-Type": "application/json"})
    try:
        with opener(req, timeout=20) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"a dashboard elutasította (HTTP {e.code}): {e.read().decode('utf-8', 'replace')[:200]}") from None


def apply(dev, cmd: dict, p: dict, sleep=time.sleep) -> tuple[dict, dict]:
    """Egy parancs: ellenőrzés, egyetlen állítás, visszaolvasás. (visszajelzés, friss mérés)"""
    def res(ok, note):
        return {"id": cmd.get("id"), "ok": ok, "note": note}
    try:
        t = float(cmd["temp"])
        if not T_MIN <= t <= T_MAX or t * 2 != int(t * 2):
            return res(False, "tiltott hőfok"), p
        if not p["power"]:
            return res(False, "a termosztát ki van kapcsolva"), p
        if p["set_c"] == t:
            return res(True, "már ennyire volt állítva"), p
        dev.set_temp(t)
        sleep(3)
        p = payload(dev.get_full_status())
        return res(p["set_c"] == t, "beállítva" if p["set_c"] == t else f"a termosztát {p['set_c']} fokot mutat"), p
    except Exception as e:  # noqa: BLE001 (a hibát is visszajelezzük a dashboardnak)
        return res(False, f"nem sikerült ({type(e).__name__})"), p


def main() -> int:
    try:
        cfg, dev = json.loads(CFG.read_text()), connect()
        p = payload(dev.get_full_status())
        r = send(cfg, p)
        print("szoba", p["room_c"], "| beállítva", p["set_c"], "| fűt", p["heat"], "| küldés:", r.get("r"))
        if r.get("cmd"):
            ack, p = apply(dev, r["cmd"], p)
            send(cfg, p, ack)
            print("kért hőfok:", r["cmd"].get("temp"), "|", ack["note"])
    except Exception as e:  # noqa: BLE001 (az időzítő egy perc múlva újra próbálja)
        print("HIBA:", e)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
