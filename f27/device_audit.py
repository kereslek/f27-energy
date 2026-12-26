"""Használaton kívüli Tuya-eszközök listája (a tulaj kérése, 2026.12.26). CSAK OLVAS: semmit nem töröl, nem nevez át.

A Smart Life fiók minden eszközét (mindkét lakás, más otthonok is) végignézi: be van-e kötve valamelyik
dashboardba (config/devices.json, sites/o2b/devices.json), online-e, és mikor volt utoljára hír róla.
Javaslat (verdict):
  hasznalt   be van kötve valamelyik dashboardba: marad
  torolheto  nincs bekötve, offline, és legalább OLD_DAYS napja nincs hír róla
  megnezni   nincs bekötve és offline, de frissebb, vagy nem ismert az utolsó jel ideje
  el         nincs bekötve, de online: valaki használhatja
A Tuya ideje (update_time) online eszköznél beragadhat, ezért online eszközt soha nem javaslunk törlésre.

Kimenet: data/device_audit.json.enc (TITKOSÍTVA; név, otthon). A publikus logba csak darabszám megy.
Futtatás:  python -m f27.device_audit
"""

from __future__ import annotations

import json
import os
import sys
from collections import Counter
from datetime import datetime, timezone

from .crypto import password_from_env, write_encrypted_json
from .discover import ROOT, home_of, match_devices
from .tuya import TuyaClient, TuyaError

SITES = {"F27": "config/devices.json", "O2B": "sites/o2b/devices.json"}
OLD_DAYS = 90
OUT = ROOT / "data" / "device_audit.json.enc"


def secs(v) -> int | None:
    """Tuya-idő epoch másodpercben (ms-ben is jöhet); None, ha hiányzik."""
    try:
        v = int(v)
    except (TypeError, ValueError):
        return None
    if v <= 0:
        return None
    return v // 1000 if v > 10**11 else v


def verdict(used: bool, online, last: int | None, now: int) -> str:
    if used:
        return "hasznalt"
    if online is not False:
        return "el"
    return "torolheto" if last and now - last >= OLD_DAYS * 86400 else "megnezni"


def audit(devices: list[dict], configs: dict[str, dict], homes: dict, now: int) -> list[dict]:
    """configs: jel -> eszközkonfig. Tiszta függvény, tesztelhető."""
    used: dict[str, str] = {}
    site_home: dict[str, str] = {}
    for tag, cfg in configs.items():
        res = match_devices(devices, cfg["devices"], cfg.get("role_categories"))
        for pink, d in res.mapping.items():
            used[d["id"]] = f"{tag} {pink}"
        for pink, lst in res.conflicts.items():          # bizonytalan párosítás: inkább használtnak vesszük
            for d in lst:
                used.setdefault(d["id"], f"{tag} {pink}?")
        hs = Counter(str(home_of(d)) for d in res.mapping.values() if home_of(d))
        if hs:
            site_home[hs.most_common(1)[0][0]] = tag
    out = []
    for d in devices:
        h = str(home_of(d) or "")
        times = [t for t in (secs(d.get(k)) for k in ("update_time", "active_time", "create_time")) if t]
        last = max(times) if times else None
        out.append({"id": d["id"], "name": d.get("name"), "product": d.get("product_name"), "category": d.get("category"),
                    "home": site_home.get(h) or homes.get(h) or "ismeretlen otthon", "online": d.get("online"),
                    "sub": d.get("sub"), "used": used.get(d["id"]), "last": last,
                    "added": secs(d.get("active_time")) or secs(d.get("create_time")),
                    "days": (now - last) // 86400 if last else None,
                    "verdict": verdict(d["id"] in used, d.get("online"), last, now)})
    order = {"torolheto": 0, "megnezni": 1, "el": 2, "hasznalt": 3}
    out.sort(key=lambda r: (order[r["verdict"]], r["home"], -(r["days"] or 0)))
    return out


def main() -> int:
    password = password_from_env()
    client = TuyaClient.from_env()
    try:
        devices = client.list_devices(os.environ.get("TUYA_UID", "").strip() or None)
    except TuyaError as e:
        print(f"::error::Tuya eszközlista hiba: code={e.code}")
        return 1
    homes = {}
    for h in {str(home_of(d)) for d in devices if home_of(d)}:
        try:
            homes[h] = (client.get(f"/v1.0/homes/{h}") or {}).get("name")
        except TuyaError:
            pass
    now = datetime.now(timezone.utc)
    configs = {t: json.loads((ROOT / p).read_text(encoding="utf-8")) for t, p in SITES.items()}
    rows = audit(devices, configs, homes, int(now.timestamp()))
    write_encrypted_json(OUT, {"generated_at": now.isoformat(timespec="seconds"), "old_days": OLD_DAYS, "rows": rows}, password)
    c = Counter(r["verdict"] for r in rows)
    print(f"Eszközök a fiókban: {len(rows)}. Bekötve: {c['hasznalt']}, törlésre javasolt: {c['torolheto']}, "
          f"megnézendő: {c['megnezni']}, nincs bekötve, de online: {c['el']}. Semmi nem lett törölve.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
