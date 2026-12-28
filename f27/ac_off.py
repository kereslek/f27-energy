"""O2B: IR-es klíma KI-kapcsolása a tulaj kérésére (egyszeri, kézi; BE-kapcsolni nem tud).

Actions > "Klíma KI (O2B, egyszeri)". A klímát a szoba Smart IR egysége vezérli, visszajelzése nincs: a "KI" azt
jelenti, hogy az IR-parancs kiment; hogy a klíma valóban leállt, azt a szoba hőfoka mutatja meg.
A log publikus: csak OK / HIBA. A részletek titkosítva: data/o2b/ac_off.json.enc
"""
from __future__ import annotations

import os
import sys
import time
from datetime import datetime, timezone

from .crypto import password_from_env, read_encrypted_json, write_encrypted_json
from .discover import ROOT
from .tuya import TuyaClient, TuyaError, err_text

OUT = ROOT / "data/o2b/ac_off.json.enc"
GAP_S = 3.5            # két klíma között legalább 3 mp (kapcsolási szabály)


def pair(found: dict, pink: str) -> tuple[str, str] | None:
    """(klíma id, IR-egység id): a klíma a felderítés párosításából, az IR-egység az azonos szobanévből
    ("Klíma - X" és "Smart IR - X"). A nevek nem kerülnek a kódba, mert személynevet is tartalmazhatnak."""
    devs, ac = found["devices"], (found.get("mapping") or {}).get(pink)
    name = next((d["name"] for d in devs if d["id"] == ac), "")
    if not name.startswith("Klíma - "):
        return None
    irs = [d["id"] for d in devs if d["name"] == "Smart IR - " + name[len("Klíma - "):]]
    return (ac, irs[0]) if len(irs) == 1 else None


def turn_off(tc, ac: str, ir: str, dry: bool = False) -> dict:
    """Egyetlen KI parancs; a második út csak akkor megy, ha az első hibával tért vissza."""
    log: dict = {"steps": []}

    def call(name, method, path, body=None):
        try:
            r = tc.request(method, path, body=body)
            log["steps"].append({"step": name, "ok": r is not False, "result": r})
            return r
        except TuyaError as e:
            log["steps"].append({"step": name, "ok": False, "error": err_text(e)})
            return None

    base = f"/v2.0/infrareds/{ir}"
    call("before", "GET", f"{base}/remotes/{ac}/ac/status")
    if dry:
        return {**log, "sent": False}
    sent = call("command", "POST", f"/v1.0/devices/{ac}/commands",
                {"commands": [{"code": "PowerOff", "value": "PowerOff"}]})
    if not sent:
        sent = call("ir", "POST", f"{base}/air-conditioners/{ac}/command", {"code": "power", "value": 0})
    call("after", "GET", f"{base}/remotes/{ac}/ac/status")
    return {**log, "sent": bool(sent)}


def main() -> int:
    pw = password_from_env()
    pinks = os.environ.get("AC", "K3").split("+")
    found = read_encrypted_json(ROOT / "data/o2b/devices.json.enc", pw)
    ids = [pair(found, p) for p in pinks]
    if not all(ids):
        print("HIBA: az eszköz nem egyértelmű, semmi nem történt.")
        return 1
    dry = os.environ.get("CONFIRM") != "IGEN"
    tc, out = TuyaClient.from_env(), []
    for n, (pink, (ac, ir)) in enumerate(zip(pinks, ids)):
        if n:
            time.sleep(GAP_S)
        res = turn_off(tc, ac, ir, dry)
        out.append({"pink": pink, "at": datetime.now(timezone.utc).isoformat(), **res})
        for st in res["steps"]:
            print(pink, st["step"], "OK" if st["ok"] else "HIBA " + st.get("error", ""))
        print(pink, "Próba." if dry else "KI parancs elküldve." if res["sent"] else "HIBA: a parancs NEM ment ki.")
    write_encrypted_json(OUT, {"at": datetime.now(timezone.utc).isoformat(), "dry": dry, "acs": out}, pw)
    return 0 if dry or all(o["sent"] for o in out) else 1


if __name__ == "__main__":
    sys.exit(main())
