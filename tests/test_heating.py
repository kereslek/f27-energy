"""A gázkazán-termosztát (O2B) bekötésének őrei: csak a hőfokot állíthatja, a kulcs nem kerül a repóba, a függvény szűk."""
import io
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
import importlib.util  # noqa: E402

spec = importlib.util.spec_from_file_location("termosztat", ROOT / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
OLD = (ROOT / "supabase/migrations/031_heating.sql").read_text(encoding="utf-8")
SQL = (ROOT / "supabase/migrations/032_heat_ctl.sql").read_text(encoding="utf-8")
PY = (ROOT / "kali/termosztat.py").read_text(encoding="utf-8")


class HeatingTest(unittest.TestCase):
    def test_only_setpoint(self):
        self.assertEqual(re.findall(r"\.(set_\w+|switch_to_\w+)\(", PY), ["set_temp"])

    def test_apply_guards(self):
        class Dev:
            def __init__(self): self.t, self.calls = 21.5, []
            def set_temp(self, t): self.calls.append(t); self.t = t
            def get_full_status(self):
                return {"room_temp": 21, "thermostat_temp": self.t, "active": 0, "power": 1, "auto_mode": 0}
        for temp, power, ok, calls in ((22, True, True, [22.0]), (21.5, True, True, []), (28, True, False, []), (15.5, True, False, []),
                                       (22.3, True, False, []), ("x", True, False, []), (22, False, False, [])):
            d = Dev(); p = T.payload(d.get_full_status()); p["power"] = power
            ack, _ = T.apply(d, {"id": 7, "temp": temp}, p, sleep=lambda s: None)
            self.assertEqual((ack["id"], ack["ok"], d.calls), (7, ok, calls), temp)

    def test_payload_and_send(self):
        p = T.payload({"room_temp": 21.6, "thermostat_temp": 21.5, "active": 0, "power": 1, "auto_mode": 0, "hour": 18})
        self.assertEqual(p, {"room_c": 21.6, "set_c": 21.5, "heat": False, "power": True, "auto": False})
        got = {}

        def op(req, timeout):
            got.update(url=req.full_url, body=json.loads(req.data)); return io.BytesIO(b'{"r": "ok", "cmd": null}')
        self.assertEqual(T.send({"url": "https://x.invalid/", "key": "k", "token": "t"}, p, None, op), {"r": "ok", "cmd": None})
        self.assertEqual(got, {"url": "https://x.invalid/rest/v1/rpc/heat_push", "body": {"p_key": "t", "p": p, "p_ack": None}})

    def test_sql_is_narrow(self):
        self.assertIn("set search_path = ''", SQL)
        self.assertEqual(re.findall(r"grant ([^;]+) to anon;", SQL), ["execute on function public.heat_push(text, jsonb, jsonb)"])
        self.assertIn("pink not in ('M1', 'H1')", OLD)
        self.assertIn("share_ok()", OLD)


if __name__ == "__main__":
    unittest.main()
