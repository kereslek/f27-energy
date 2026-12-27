"""A gázkazán-termosztát (O2B) bekötésének őrei: csak olvas, a kulcs nem kerül a repóba, a függvény szűk."""
import io
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
import importlib.util  # noqa: E402

spec = importlib.util.spec_from_file_location("termosztat", ROOT / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
SQL = (ROOT / "supabase/migrations/031_heating.sql").read_text(encoding="utf-8")
PY = (ROOT / "kali/termosztat.py").read_text(encoding="utf-8")


class HeatingTest(unittest.TestCase):
    def test_read_only(self):
        self.assertNotRegex(PY, r"\.set_\w+\(|switch_to_|\.set_power|set_schedule")

    def test_payload_and_send(self):
        p = T.payload({"room_temp": 21.6, "thermostat_temp": 21.5, "active": 0, "power": 1, "auto_mode": 0, "hour": 18})
        self.assertEqual(p, {"room_c": 21.6, "set_c": 21.5, "heat": False, "power": True, "auto": False})
        got = {}

        def op(req, timeout):
            got.update(url=req.full_url, body=json.loads(req.data)); return io.BytesIO(b'"ok"')
        self.assertEqual(T.send({"url": "https://x.invalid/", "key": "k", "token": "t"}, p, op), "ok")
        self.assertEqual(got, {"url": "https://x.invalid/rest/v1/rpc/heat_push", "body": {"p_key": "t", "p": p}})

    def test_sql_is_narrow(self):
        self.assertIn("set search_path = ''", SQL)
        self.assertEqual(re.findall(r"grant ([^;]+) to anon;", SQL), ["execute on function public.heat_push(text, jsonb)"])
        self.assertIn("pink not in ('M1', 'H1')", SQL)
        self.assertIn("share_ok()", SQL)


if __name__ == "__main__":
    unittest.main()
