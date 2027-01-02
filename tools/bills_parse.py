"""MVM-számlák (PDF-ből `pdftotext -layout` szöveg) -> számla- és tételsorok. Csak helyben fut, a kimenete titkosítva megy a repóba.

    python tools/bills_parse.py <mappa a .txt fájlokkal> <kimenet.json>   # {"<gyári szám utolsó 4 jegye>": ...} szűrés nélkül

A repóba csak a data/bills.json.enc és a data/o2b/bills.json.enc kerül (f27/bills.py tölti be)."""
import json
import re
import sys
from pathlib import Path

DAY = r"(\d{4}\.\d\d\.\d\d)\.?"
ROW = re.compile(rf"^\s*(?P<meter>\d{{8,}}-?)\s+{DAY}\s*-\s*{DAY}\s+(?P<rest>.+)$")


def num(s, dot_thousands):
    s = s.strip().replace("\xa0", " ")
    s = s.replace(".", "") if dot_thousands else s
    return float(s.replace(" ", "").replace(",", "."))


def iso(d):
    return d.replace(".", "-")


def parse(text):
    gas = "Földgáz" in text[:600]
    dot = not gas
    b = {"id": re.search(r"Számla sorszáma:\s*(\d+)", text).group(1), "utility": "gaz" if gas else "villany",
         "kind": "elszamolo" if "elszámoló számla" in text[:600] else "resz" if "részszámla" in text[:600] else "egyeb"}
    m = re.search(rf"Elszámol(?:t|ási) időszak:\s*{DAY}\s*-\s*{DAY}", text)
    b["period_from"], b["period_to"] = (iso(m.group(1)), iso(m.group(2))) if m else (None, None)
    b["issued"] = iso(re.search(rf"Számla kelte:\s*{DAY}", text).group(1))
    m = re.search(rf"Fizetési határidő:\s*{DAY}", text)
    b["due"] = iso(m.group(1)) if m else None
    m = re.search(r"Fizetendő összeg:\s*(-?[\d. ]+) ?Ft", text)
    b["payable_ft"] = num(m.group(1), dot) if m else None
    m = re.search(r"Bruttó számlaérték összesen\**(.*)", text)
    b["gross_ft"] = num(re.split(r"\s{2,}", m.group(1).strip())[-1], dot) if m else None
    lines = []
    rows = text.splitlines()
    for i_row, raw in enumerate(rows):
        m = ROW.match(raw)
        if not m:
            continue
        meter = m["meter"]
        if meter.endswith("-"):                        # a régi elrendezés a gyári számot két sorba töri
            meter = meter[:-1] + re.match(r"\s*(\d+)", rows[i_row + 1]).group(1)
        c = re.split(r"\s{2,}", m["rest"].strip())
        mode = next((x for x in c if x in ("Leol", "Becs", "Dikt", "Ell")), None)
        ln = {"meter": meter[-4:], "period_from": iso(m.group(2)), "period_to": iso(m.group(3)), "read_mode": mode,
              "start_value": None, "end_value": None, "unit": "m3" if gas else "kWh", "qty_corr": None, "mj": None}
        if mode:
            i = c.index(mode)
            ln["start_value"], ln["end_value"] = num(c[i - 2], dot), num(c[i - 1], dot)
            c = c[i + 1:]
        ln["qty"] = num(c[0], dot)
        if gas:
            ln["qty_corr"], ln["mj"] = num(c[2], False), num(c[4], False)
        lines.append(ln)
    return b, lines


def main(src, out):
    bills, bad = {}, []
    for f in sorted(Path(src).glob("*.txt")):
        t = f.read_text(encoding="utf-8")
        if "Számla sorszáma" not in t:
            bad.append(f.name)
            continue
        b, ls = parse(t)
        bills[b["id"]] = {**b, "lines": ls}
    Path(out).write_text(json.dumps(sorted(bills.values(), key=lambda b: (b["issued"], b["id"])), ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(bills)} számla, {sum(len(b['lines']) for b in bills.values())} tétel, olvashatatlan: {len(bad)}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
