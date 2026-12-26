"""O2B: egy IR-es klíma KI-kapcsolása a tulaj kérésére (egyszeri, kézi; BE-kapcsolni nem tud).

Actions > "Klíma KI (O2B, egyszeri)". A klímát a szoba Smart IR egysége vezérli, visszajelzése nincs: a "KI" azt
jelenti, hogy az IR-parancs kiment; hogy a klíma valóban leállt, azt a szoba hőfoka mutatja meg.
A log publikus: csak OK / HIBA. A részletek titkosítva: data/o2b/ac_off.json.enc
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timezone

from .crypto import password_from_env, read_encrypted_json, write_encrypted_json
from .discover import ROOT
from .tuya import TuyaClient, TuyaError, err_text

OUT = ROOT / "data/o2b/ac_off.json.enc"
ACS = {"K3": ("Klíma - Kagyló", "Smart IR - Kagyló")}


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
    pink = os.environ.get("AC", "K3")
    ac_name, ir_name = ACS[pink]
    devs = read_encrypted_json(ROOT / "data/o2b/devices.json.enc", pw)["devices"]
    ids = {n: [d["id"] for d in devs if d["name"] == n] for n in (ac_name, ir_name)}
    if any(len(v) != 1 for v in ids.values()):
        print("HIBA: az eszköz nem egyértelmű, semmi nem történt.")
        return 1
    dry = os.environ.get("CONFIRM") != "IGEN"
    res = turn_off(TuyaClient.from_env(), ids[ac_name][0], ids[ir_name][0], dry)
    write_encrypted_json(OUT, {"at": datetime.now(timezone.utc).isoformat(), "pink": pink, "dry": dry, **res}, pw)
    for s in res["steps"]:
        print(s["step"], "OK" if s["ok"] else "HIBA " + s.get("error", ""))
    print("Próba." if dry else "KI parancs elküldve." if res["sent"] else "A parancs NEM ment ki.")
    return 0 if dry or res["sent"] else 1


if __name__ == "__main__":
    sys.exit(main())
