"""Számlák és valós mérőállások a Supabase-be (bills, bill_lines, meter_points; 044_keep_forever.sql), csak a tulajnak.

    python -m f27.bills load                          # a telephely titkosított számláiból és mérőállásaiból (Actions)
    python -m f27.bills pack <all.json> <mérők>       # helyben: tools/bills_parse.py kimenete -> titkosított fájl

Az all.json-ban több ingatlan számlája lehet: a pack csak a felsorolt mérők (utolsó 4 jegy) számláit teszi el.
Publikus logba csak darabszám megy."""
from __future__ import annotations

import json
import sys
from pathlib import Path

from .crypto import password_from_env, read_encrypted_json, write_encrypted_json
from .site import SITE

REAL = ("Leol", "Dikt", "Ell")                 # a Becs soha nem valós pont (CLAUDE.md 5. fejezet, egyeztetési szabály)


def pack(bills: list[dict], meters: set[str]) -> list[dict]:
    return [b for b in bills if b["lines"] and all(ln["meter"] in meters for ln in b["lines"])]


def file_points(doc: dict) -> list[dict]:
    """A repóban lévő meter_readings.json (F27: readings + gas + water; O2B: electricity + gas) valós pontjai."""
    out = []

    def add(meter, label, day, value, mode):
        if value is not None:
            out.append({"meter": meter, "label": label, "day": day, "value": value, "mode": mode or "Dikt"})
    for r in doc.get("readings", []):          # F27: két villanyóra egy sorban
        add("7754", "A1", r["date"], r.get("A1"), r.get("mode"))
        add("4809", "B", r["date"], r.get("B"), r.get("mode"))
    for key, label, field in (("electricity", "A1", "kwh"), ("gas", "gáz", "m3"), ("water", "víz", "m3")):
        sec = doc.get(key) or {}
        for r in sec.get("readings", []):
            add(sec["meter"]["last4"], label, r["date"], r.get(field), r.get("mode"))
    return out


def points(doc: dict, bills: list[dict]) -> list[dict]:
    """A fájl pontjai + a számlák valós záró állásai. Ami a fájl pontjai közt visszafelé lépne (hibás diktálás), kimarad."""
    base = {(p["meter"], p["day"]): p for p in file_points(doc)}
    labels = {p["meter"]: p["label"] for p in base.values()}
    out = dict(base)
    for b in bills:
        for ln in b["lines"]:
            k = (ln["meter"], ln["period_to"])
            if ln.get("read_mode") not in REAL or k in base:
                continue
            same = [p for p in base.values() if p["meter"] == ln["meter"]]
            if any(p["value"] > ln["end_value"] for p in same if p["day"] < k[1]) or \
               any(p["value"] < ln["end_value"] for p in same if p["day"] > k[1]):
                continue
            label = labels.get(ln["meter"]) or ("gáz (régi mérő)" if b["utility"] == "gaz" else "villany")
            out[k] = {"meter": k[0], "label": label, "day": k[1], "value": ln["end_value"], "mode": ln["read_mode"]}
    return sorted(out.values(), key=lambda p: (p["meter"], p["day"]))


def rows(bills: list[dict]) -> tuple[list[dict], list[dict]]:
    heads = [{k: v for k, v in b.items() if k != "lines"} for b in bills]
    lines = [{"bill_id": b["id"], "n": i, **ln} for b in bills for i, ln in enumerate(b["lines"], 1)]
    return heads, lines


def load() -> None:
    from .supa import SupabaseRest
    bills = read_encrypted_json(SITE.data_dir / "bills.json.enc", password_from_env())["bills"]
    doc = json.loads((SITE.devices_config.parent / "meter_readings.json").read_text(encoding="utf-8"))
    heads, lines = rows(bills)
    pts = points(doc, bills)
    sb = SupabaseRest.from_env()
    sb.upsert("bills", heads, on_conflict="id")
    sb.upsert("bill_lines", lines, on_conflict="bill_id,n")
    sb.upsert("meter_points", pts, on_conflict="meter,day")
    print(f"Számlák: {len(heads)}, tételek: {len(lines)}, valós mérőállások: {len(pts)}")


if __name__ == "__main__":
    if sys.argv[1:2] == ["load"]:
        load()
    elif sys.argv[1:2] == ["pack"]:
        got = pack(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")), set(sys.argv[3].split(",")))
        write_encrypted_json(SITE.data_dir / "bills.json.enc", {"bills": got}, password_from_env())
        print(f"{len(got)} számla titkosítva")
    else:
        sys.exit("használat: load | pack <all.json> <mérő,mérő>")
