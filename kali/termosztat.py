#!/usr/bin/env python3
"""Computherm E400RF (O2B) -> dashboard. CSAK OLVAS: a termosztáton semmit nem állít.

Az otthoni Kali gépen fut 5 percenként (systemd időzítő, kali/telepit.sh). A helyi hálózaton kiolvassa a
termosztátot (Hysen / Broadlink protokoll, UDP), és a Supabase heat_push() függvényének küldi.
Beállítás: config.json ugyanebben a mappában (url, key, token); a token csak ezen a gépen van meg.
"""
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

CFG = Path(__file__).resolve().parent / "config.json"


def read_status() -> dict:
    import broadlink
    for wait in (5, 10):
        found = [d for d in broadlink.discover(timeout=wait) if d.type == "HYS"]
        if found:
            found[0].auth()
            return found[0].get_full_status()
    raise RuntimeError("nem találom a termosztátot a hálózaton")


def payload(s: dict) -> dict:
    return {"room_c": float(s["room_temp"]), "set_c": float(s["thermostat_temp"]), "heat": bool(s["active"]),
            "power": bool(s["power"]), "auto": bool(s["auto_mode"])}


def send(cfg: dict, p: dict, opener=urllib.request.urlopen) -> str:
    req = urllib.request.Request(cfg["url"].rstrip("/") + "/rest/v1/rpc/heat_push", method="POST",
                                 data=json.dumps({"p_key": cfg["token"], "p": p}).encode(),
                                 headers={"apikey": cfg["key"], "Content-Type": "application/json"})
    try:
        with opener(req, timeout=20) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"a dashboard elutasította (HTTP {e.code}): {e.read().decode('utf-8', 'replace')[:200]}") from None


def main() -> int:
    try:
        p = payload(read_status())
        r = send(json.loads(CFG.read_text()), p)
    except Exception as e:  # noqa: BLE001 (az időzítő 5 perc múlva újra próbálja)
        print("HIBA:", e)
        return 1
    print("szoba", p["room_c"], "| beállítva", p["set_c"], "| fűt", p["heat"], "| küldés:", r)
    return 0


if __name__ == "__main__":
    sys.exit(main())
