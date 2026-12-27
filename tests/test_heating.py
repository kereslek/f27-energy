"""A gázkazán-termosztát (O2B) bekötésének őrei: csak a hőfokot állíthatja, a kulcs nem kerül a repóba, a függvény szűk."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
import importlib.util  # noqa: E402

spec = importlib.util.spec_from_file_location("termosztat", ROOT / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
OLD = (ROOT / "supabase/migrations/031_heating.sql").read_text(encoding="utf-8")
SQL = (ROOT / "supabase/migrations/032_heat_ctl.sql").read_text(encoding="utf-8") + (ROOT / "supabase/migrations/033_heat_fast.sql").read_text(encoding="utf-8")
PY = (ROOT / "kali/termosztat.py").read_text(encoding="utf-8")


class Dev:
    def __init__(self, power=1, lag=0): self.t, self.new, self.calls, self.power, self.lag = 21.5, None, [], power, lag
    def set_temp(self, t): self.calls.append(t); self.new = t
    def get_full_status(self):
        if self.new is not None:
            if self.lag <= 0: self.t = self.new
            self.lag -= 1
        return {"room_temp": 21, "thermostat_temp": self.t, "active": 0, "power": self.power, "auto_mode": 0}
    def th(self):
        x = T.Thermostat(); x.dev = self
        return x


class HeatingTest(unittest.TestCase):
    def test_only_setpoint(self):
        self.assertEqual(re.findall(r"\.(set_\w+|switch_to_\w+)\(", PY), ["set_temp"])

    def test_apply_guards(self):
        for temp, power, ok, calls in ((22, 1, True, [22.0]), (21.5, 1, True, []), (28, 1, False, []), (15.5, 1, False, []),
                                       (22.3, 1, False, []), ("x", 1, False, []), (22, 0, False, [])):
            d = Dev(power=power)
            ack, _ = T.apply(d.th(), {"id": 7, "temp": temp}, sleep=lambda s: None)
            self.assertEqual((ack["id"], ack["ok"], d.calls), (7, ok, calls), temp)

    def test_apply_waits_for_slow_device_but_sets_once(self):
        d = Dev(lag=3)
        ack, p = T.apply(d.th(), {"id": 1, "temp": 22}, sleep=lambda s: None)
        self.assertEqual((ack["ok"], d.calls, p["set_c"]), (True, [22.0], 22.0))
        ack, _ = T.apply(Dev(lag=99).th(), {"id": 1, "temp": 22}, sleep=lambda s: None)
        self.assertFalse(ack["ok"])

    def test_apply_survives_lost_packet(self):
        d = Dev(); real, n = d.get_full_status, [0]

        def flaky():
            n[0] += 1
            if n[0] in (1, 3): raise TimeoutError
            return real()
        d.get_full_status = flaky; th = d.th(); th.get = lambda: d
        ack, _ = T.apply(th, {"id": 1, "temp": 22}, sleep=lambda s: None)
        self.assertEqual((ack["ok"], d.calls), (True, [22.0]))

    def test_payload(self):
        p = T.payload({"room_temp": 21.6, "thermostat_temp": 21.5, "active": 0, "power": 1, "auto_mode": 0, "hour": 18})
        self.assertEqual(p, {"room_c": 21.6, "set_c": 21.5, "heat": False, "power": True, "auto": False})

    def test_bridge_idle_fast_and_command(self):
        now, d, calls, cmds = [100.0], Dev(), [], [None, None, {"id": 3, "temp": 22}, None]

        class Fake:
            def call(self, fn, body):
                calls.append((fn, body.get("p_ack")))
                return {"fast": len(calls) > 2, "cmd": cmds.pop(0)} if fn == "heat_poll" else {"r": "ok", "cmd": None}
        b = T.Bridge(Fake(), d.th(), clock=lambda: now[0], sleep=lambda s: None)
        self.assertEqual(b.step(), T.IDLE_S)                       # első kör: mérés is megy
        self.assertEqual([c[0] for c in calls], ["heat_poll", "heat_push"])
        now[0] += 4
        self.assertEqual(b.step(), T.FAST_S)                       # nyitott ablak: sűrűbben, de új mérés nélkül
        self.assertEqual(len(calls), 3)
        b.step()
        self.assertEqual((d.calls, calls[-1][0], calls[-1][1]["ok"]), ([22.0], "heat_push", True))

    def test_sql_is_narrow(self):
        self.assertIn("set search_path = ''", SQL)
        self.assertEqual(re.findall(r"grant ([^;]+) to anon;", SQL), ["execute on function public.heat_push(text, jsonb, jsonb)", "execute on function public.heat_poll(text)"])
        self.assertIn("pink not in ('M1', 'H1')", OLD)
        self.assertIn("share_ok()", OLD)


if __name__ == "__main__":
    unittest.main()
