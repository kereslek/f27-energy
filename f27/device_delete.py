"""A tulaj által jóváhagyott, használaton kívüli Tuya-eszközök törlése (egyszeri, kézzel indított).

Csak az törölhető, ami rajta van a jóváhagyott listán (data/device_delete.json.enc: név, otthon, típus), ÉS a mostani
friss lista szerint is törölhető: egyik dashboardba sincs bekötve, offline, és legalább 90 napja néma (device_audit).
Bármi eltérés (hiányzik, két egyforma, közben online lett): azt az eszközt kihagyja.
Sorrend: először EGY eszköz; csak akkor megy tovább, ha az eltűnt a listából, és más nem tűnt el vele.
Nem vonható vissza. A publikus logba csak darabszám és hibakód megy; az eredmény titkosítva ugyanabba a fájlba kerül.
Futtatás:  CONFIRM=IGEN python -m f27.device_delete     (CONFIRM nélkül: csak kiírja, hány menne)
"""

from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone

from .crypto import password_from_env, read_encrypted_json, write_encrypted_json
from .device_audit import SITES, audit
from .discover import ROOT, home_of
from .tuya import TuyaClient, TuyaError

LIST = ROOT / "data" / "device_delete.json.enc"
MAX = 8


def key(r: dict) -> tuple:
    return (r.get("home"), r.get("name"), r.get("product"))


def pick(approved: list[dict], rows: list[dict]) -> tuple[list[dict], list[tuple[dict, str]]]:
    """(törölhető sorok, kihagyottak okkal). Tiszta függvény."""
    ok, skip = [], []
    for a in approved:
        m = [r for r in rows if key(r) == key(a)]
        if len(m) != 1:
            skip.append((a, "nincs meg" if not m else "több egyforma"))
        elif m[0]["verdict"] != "torolheto" or m[0]["used"] or m[0]["online"] is not False:
            skip.append((a, "már nem törölhető"))
        else:
            ok.append(m[0])
    return ok, skip


def main() -> int:
    password = password_from_env()
    doc = read_encrypted_json(LIST, password)
    approved = doc["approved"]
    if len(approved) > MAX:
        print("::error::Túl hosszú lista")
        return 1
    client = TuyaClient.from_env()
    uid = os.environ.get("TUYA_UID", "").strip() or None

    def ids() -> set[str]:
        return {d["id"] for d in client.list_devices(uid)}

    def settle() -> set[str]:
        """A törlés a Tuya listájában néhány mp késéssel látszik (2026.12.26): legfeljebb kb. 1 percig várunk rá."""
        left = ids()
        for _ in range(8):
            if not gone & left:
                break
            time.sleep(7)
            left = ids()
        return left

    gone: set[str] = set()
    devices = client.list_devices(uid)
    homes = {}
    for h in {str(home_of(d)) for d in devices if home_of(d)}:
        try:
            homes[h] = (client.get(f"/v1.0/homes/{h}") or {}).get("name")
        except TuyaError:
            pass
    configs = {t: json.loads((ROOT / p).read_text(encoding="utf-8")) for t, p in SITES.items()}
    now = datetime.now(timezone.utc)
    rows, before = audit(devices, configs, homes, int(now.timestamp())), {d["id"] for d in devices}
    todo, skip = pick(approved, rows)
    print(f"Eszközök: {len(before)}. Jóváhagyva: {len(approved)}, törölhető: {len(todo)}, kihagyva: {len(skip)}.")
    if os.environ.get("CONFIRM", "").strip() != "IGEN":
        print("Próba: semmi nem lett törölve.")
        return 0
    log, rc = [], 0
    for i, r in enumerate(todo):
        try:
            if (client.get(f"/v1.0/devices/{r['id']}") or {}).get("online") is not False:   # utolsó ellenőrzés
                log.append([*key(r), "közben online lett"])
                continue
            client.request("DELETE", f"/v1.0/devices/{r['id']}")
        except TuyaError as e:
            print(f"::error::{i + 1}. eszköz: Tuya-hiba, code={e.code}. Megállok.")
            log.append([*key(r), f"hiba {e.code}"])
            rc = 1
            break
        gone.add(r["id"])
        time.sleep(3)
        if i == 0:
            left = settle()
            if before - left != gone:
                print("::error::Az első törlés után nem a várt lista jött vissza. Megállok.")
                log.append([*key(r), "a lista eltér"])
                rc = 1
                break
            print("Az első eszköz rendben eltűnt, folytatom.")
        log.append([*key(r), "törölve"])
    left = settle()
    doc.update(done_at=now.isoformat(timespec="seconds"), log=doc.get("log", []) + log, skipped=[[*key(a), w] for a, w in skip],
               before=len(before), after=len(left), unexpected=len((before - left) - gone))
    write_encrypted_json(LIST, doc, password)
    print(f"Törölve: {len(before - left)}. Maradt: {len(left)}. Nem várt eltűnés: {len((before - left) - gone)}.")
    return rc


if __name__ == "__main__":
    sys.exit(main())
