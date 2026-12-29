"""Hosszabb életű, csak olvasó bemutató link felvétele (a tulaj kérése, 2026.12.11).

A tokent NEM ez a szkript készíti: a tulaj (vagy a munkamenet) helyben generálja, és csak a
SHA-256 lenyomatát adja át (SHARE_HASH). Így a token soha nem kerül a publikus Actions-logba, a
repóba vagy az adatbázisba; a lenyomatból linket nem lehet visszafejteni.

Környezet: SUPABASE_URL, SUPABASE_SECRET_KEY, SHARE_HASH (64 hex), SHARE_DAYS (1-30), SHARE_NOTE.
A link az első megnyitástól SHARE_DAYS napig él, egy eszközhöz kötődik, csak olvas, és a tulaj a
térképen (Fiók > Hozzáférések > Bemutató linkek) bármikor visszavonhatja. A publikus logba csak OK/HIBA.
"""

from __future__ import annotations

import os
import re
import sys
from datetime import datetime, timedelta, timezone

from .supa import SupabaseRest


def main() -> int:
    h = (os.environ.get("SHARE_HASH") or "").strip().lower()
    if not re.fullmatch(r"[0-9a-f]{64}", h):
        print("HIBA: a SHARE_HASH nem 64 jegyű hexa lenyomat.")
        return 1
    try:
        days = int(os.environ.get("SHARE_DAYS") or "7")
    except ValueError:
        days = 0
    if not 1 <= days <= 30:
        print("HIBA: a SHARE_DAYS 1 és 30 között lehet.")
        return 1
    note = re.sub(r"[\x00-\x1f]", "", os.environ.get("SHARE_NOTE") or "")[:60].strip() or None
    sb = SupabaseRest.from_env()
    if sb is None:
        print("HIBA: hiányzik a Supabase-kulcs.")
        return 1
    if sb.select("share_links", "id", token_hash=f"eq.{h}"):
        print("HIBA: ez a lenyomat már szerepel.")
        return 1
    # SHARE_DEVICES > 1: közös link (039_share_group.sql): a létrehozástól él, ennyi eszközön nyitható meg
    try:
        devices = int(os.environ.get("SHARE_DEVICES") or "1")
    except ValueError:
        devices = 0
    if not 1 <= devices <= 50:
        print("HIBA: a SHARE_DEVICES 1 és 50 között lehet.")
        return 1
    now = datetime.now(timezone.utc)
    group = {} if devices == 1 else {
        "max_devices": devices, "full_view": True, "expires_at": (now + timedelta(days=days)).isoformat()}
    sb.insert("share_links", [{
        **group,
        "token_hash": h, "note": note,
        "open_by": (now + timedelta(days=days)).isoformat(),
        "duration": f"{days} days",
    }])
    ok = bool(sb.select("share_links", "id", token_hash=f"eq.{h}"))
    print("Bemutató link felvéve: " + ("OK" if ok else "HIBA"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
