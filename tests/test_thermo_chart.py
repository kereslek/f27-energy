"""041_thermo_chart.sql és web/js/thermo.js őrei: ki látja, mi nem kerül ki, és hogy számol az előrejelzés."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SQL = (ROOT / "supabase/migrations/041_thermo_chart.sql").read_text(encoding="utf-8")

JS = """
require(process.argv[1]); const T=globalThis.F27Thermo, H=36e5, now=Date.parse('2026-12-29T17:00:00Z');
const live={'1':22.3,'2':21.1,'3':26,'4':23.5,'12':25.3,'13':21}, rows=[];
for(let i=48;i>=0;i--) rows.push({t:new Date(now-i*H/2).toISOString(),s:i?0:3,w:i?0:3100,h:i?null:'on',a:'none',b:[21,21.5],v:true,...live});
const fc={t:new Date(now).toISOString(),off:Array(12).fill(21),one:[],three:Array.from({length:12},(_,i)=>21+.3*(i+1))};
const D={now,live,stage:3,rows,fc,wx:[],wins:[],cook:[]}, o={};
for(const p of ['1','2','3','4','12','13']){const P=T.predict(D,p,3);o[p]=[P.line.length,P.line.every(Number.isFinite),P.lo.every((x,i)=>x<=P.line[i]+1e-9&&P.hi[i]>=P.line[i]-1e-9),P.src]}
o.timer=T.timerH(now); o.plan=T.plan(D,3); o.off=T.predict(D,'2',0).line[12]; o.on=T.predict(D,'2',3).line[12]; o.one=T.predict(D,'2',1).line[12];
o.none=T.predict({...D,rows:[],live:{}},'2',3); console.log(JSON.stringify(o));
"""


class ThermoChartTest(unittest.TestCase):
    def test_sql_access(self):
        self.assertIn("public.my_role() is null and not coalesce(public.share_full(), false)", SQL)
        self.assertIn("revoke all on function public.thermo_chart() from public;", SQL)
        self.assertIn("jsonb_typeof(e->'guest_key') = 'string'", SQL)       # csak igen/nem, a foglalás azonosítója nem
        for bad in ("'checkout'", "'arrival'", "'reason'", "'pref'"):
            self.assertNotIn(bad, SQL)

    @unittest.skipUnless(shutil.which("node"), "nincs node")
    def test_forecast(self):
        r = subprocess.run(["node", "-e", JS, str(ROOT / "web/js/thermo.js")], capture_output=True, text=True, check=True)
        o = json.loads(r.stdout)
        for p in ("1", "2", "3", "4", "12", "13"):
            self.assertEqual(o[p], [13, True, True, "fc" if p == "2" else "m"])
        self.assertAlmostEqual(o["timer"], 2, places=3)                      # 18:00-kor a következő időzítő 20:00
        self.assertEqual([x[1] for x in o["plan"]], [2, 1])                  # 20:00-kor 2-es, 4 óra türelem után 1-es
        self.assertAlmostEqual(o["plan"][1][0], 4, places=3)
        self.assertTrue(o["off"] < o["one"] < o["on"] < 21 + 3.6)            # a visszavételek miatt kevesebb, mint végig 3-ason
        self.assertIsNone(o["none"])


if __name__ == "__main__":
    unittest.main()
