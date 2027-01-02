"""Számlák: a PDF-szöveg olvasása, a más ingatlan kiszűrése, csak valós mérőállás, és a 044-es megőrzés őrei."""
import importlib.util
import unittest
from pathlib import Path

from f27 import bills

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("bills_parse", ROOT / "tools/bills_parse.py")
bp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bp)
SQL = (ROOT / "supabase/migrations/044_keep_forever.sql").read_text(encoding="utf-8")

GAS = """   Földgáz elszámoló számla
  Számla sorszáma: 100000000001
  Elszámolási időszak:   2025.05.06.-2025.09.06.   Felhasználó
  Fizetendő összeg:      -1 544 Ft
  Fizetési határidő:     2025.09.29.
 Számla kelte: 2025.09.13.
 99900001111-  2025.05.06.-2025.07.31.   1 084    1 118   Becs    34    1,0035    34,12    34,77    1 187
 22
 99900001111-  2025.08.01.-2025.09.06.   1 118    1 125   Dikt     7    1,0035     7,02    34,77      244
 22
Bruttó számlaérték összesen**                       27        -1 544
"""
EL = """   Villamos energia 2. sz. részszámla
  Számla sorszáma: 800000000001
  Elszámolt időszak:   2026.10.16-2026.11.15
  Fizetendő összeg:    26.515 Ft
 Számla kelte: 2026.11.19
   9900003333     2026.10.16-2026.11.15    55.123    55.401   Becs   1.278   1   1.278
Bruttó számlaérték összesen**                 30.314
"""


class BillsTest(unittest.TestCase):
    def test_parse(self):
        b, ls = bp.parse(GAS)
        self.assertEqual((b["utility"], b["kind"], b["payable_ft"], b["gross_ft"], b["issued"]), ("gaz", "elszamolo", -1544, -1544, "2025-09-13"))
        self.assertEqual([(x["meter"], x["end_value"], x["read_mode"], x["qty"], x["qty_corr"], x["mj"]) for x in ls],
                         [("1122", 1118, "Becs", 34, 34.12, 1187), ("1122", 1125, "Dikt", 7, 7.02, 244)])
        b, ls = bp.parse(EL)
        self.assertEqual((b["utility"], b["kind"], b["payable_ft"], b["gross_ft"]), ("villany", "resz", 26515, 30314))
        self.assertEqual((ls[0]["meter"], ls[0]["qty"], ls[0]["unit"]), ("3333", 1278, "kWh"))

    def test_other_property_out(self):
        a = [{"id": "1", "lines": [{"meter": "1111"}]}, {"id": "2", "lines": [{"meter": "9999"}]}, {"id": "3", "lines": []}]
        self.assertEqual([b["id"] for b in bills.pack(a, {"1111"})], ["1"])

    def test_points_only_real(self):
        doc = {"electricity": {"meter": {"last4": "1111"}, "readings": [{"date": "2025-01-01", "kwh": 100}, {"date": "2025-09-01", "kwh": 200}]}}
        ln = lambda day, v, mode: {"utility": "villany", "lines": [{"meter": "1111", "period_to": day, "end_value": v, "read_mode": mode}]}
        pts = bills.points(doc, [ln("2025-03-01", 130, "Dikt"), ln("2025-04-01", 140, "Becs"), ln("2025-07-01", 260, "Dikt"), ln("2025-08-01", 150, None)])
        self.assertEqual([(p["day"], p["value"]) for p in pts], [("2025-01-01", 100), ("2025-03-01", 130), ("2025-09-01", 200)])

    def test_keep_forever(self):
        self.assertNotRegex(SQL.lower(), r"delete from public\.")
        self.assertNotRegex(SQL, r"to anon\b")
        self.assertEqual(SQL.count("'owner'"), 2)
        stove = (ROOT / "supabase/functions/stove/index.ts").read_text(encoding="utf-8")
        self.assertNotIn('rest("DELETE", `stove_log', stove)
        for p in (ROOT / "supabase/migrations").glob("0*.sql"):         # új tábla se törlődjön az eszközzel együtt
            if p.name > "044":
                self.assertNotRegex(p.read_text(encoding="utf-8"), r"references public\.devices[^,]*on delete cascade")


if __name__ == "__main__":
    unittest.main()
