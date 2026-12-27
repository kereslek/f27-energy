"""A gázkazán-termosztát (O2B) bekötésének őrei: csak a hőfokot állíthatja, a kulcs nem kerül a repóba, a függvény szűk."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
import importlib.util  # noqa: E402

spec = importlib.util.spec_from_file_location("termosztat", ROOT / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
OLD = (ROOT / "supabase/migrations/031_heating.sql").read_text(encoding="utf-8")
SQL = (ROOT / "supabase/migrations/032_heat_ctl.sql").read_text(encoding="utf-8") + (ROOT / "supabase/migrations/033_heat_fast.sql").read_text(encoding="utf-8") + (ROOT / "supabase/migrations/034_heat_fine.sql").read_text(encoding="utf-8") + (ROOT / "supabase/migrations/036_heat_precise.sql").read_text(encoding="utf-8") + (ROOT / "supabase/migrations/037_heat_learn.sql").read_text(encoding="utf-8") + (ROOT / "supabase/migrations/038_heat_log.sql").read_text(encoding="utf-8")
PY = (ROOT / "kali/termosztat.py").read_text(encoding="utf-8")


class Dev:
    room = 21
    def __init__(self, power=1, lag=0): self.t, self.new, self.calls, self.power, self.lag = 21.5, None, [], power, lag
    def set_temp(self, t): self.calls.append(t); self.new = t
    def get_full_status(self):
        if self.new is not None:
            if self.lag <= 0: self.t = self.new
            self.lag -= 1
        return {"room_temp": self.room, "thermostat_temp": self.t, "active": 0, "power": self.power, "auto_mode": 0}
    def th(self):
        x = T.Thermostat(); x.dev = self
        return x


class HeatingTest(unittest.TestCase):
    def test_only_setpoint(self):
        self.assertEqual(re.findall(r"\.(set_\w+|switch_to_\w+)\(", PY), ["set_temp"])

    def test_apply_guards(self):
        for temp, power, ok, calls in ((22, 1, True, [22.0]), (21.5, 1, True, []), (28, 1, False, []), (15.5, 1, False, []),
                                       (24.2, 1, False, []), ("x", 1, False, []), (22, 0, False, [])):
            d = Dev(power=power)
            ack, _ = T.apply(d.th(), {"id": 7, "temp": temp}, T.Fine(), sleep=lambda s: None)
            self.assertEqual((ack["id"], ack["ok"], d.calls), (7, ok, calls), temp)

    def test_apply_waits_for_slow_device_but_sets_once(self):
        d = Dev(lag=3)
        ack, p = T.apply(d.th(), {"id": 1, "temp": 22}, T.Fine(), sleep=lambda s: None)
        self.assertEqual((ack["ok"], d.calls, p["set_c"]), (True, [22.0], 22.0))
        ack, _ = T.apply(Dev(lag=99).th(), {"id": 1, "temp": 22}, T.Fine(), sleep=lambda s: None)
        self.assertFalse(ack["ok"])

    def test_apply_survives_lost_packet(self):
        d = Dev(); real, n = d.get_full_status, [0]

        def flaky():
            n[0] += 1
            if n[0] in (1, 3): raise TimeoutError
            return real()
        d.get_full_status = flaky; th = d.th(); th.get = lambda: d
        ack, _ = T.apply(th, {"id": 1, "temp": 22}, T.Fine(), sleep=lambda s: None)
        self.assertEqual((ack["ok"], d.calls), (True, [22.0]))

    def test_fine(self):
        import tempfile
        path = Path(tempfile.mkdtemp()) / "cel.json"
        d, f = Dev(), T.Fine(path)                                    # szoba 21, cél 21,7: a termosztát 22,0-t kap
        ack, p = T.apply(d.th(), {"id": 1, "temp": 21.7}, f, 0, sleep=lambda s: None)
        self.assertEqual((ack["ok"], d.calls, f.goal, f.want), (True, [22.0], 21.7, True))
        m = lambda room, sp=22.0, heat=True, power=True: {"room_c": room, "set_c": sp, "heat": heat, "power": power, "auto": False}
        self.assertIsNone(f.decide(m(21.7), 900))
        self.assertIsNone(f.decide(m(21.8), 500))                     # 10 percnél rövidebb fűtés nincs
        self.assertEqual(f.decide(m(21.8), 901), 21.5)
        self.assertEqual(f.decide(m(21.8), 930), 21.5)                # amíg nem vette át, újra kéri
        self.assertIsNone(f.decide(m(21.8, 21.5, False), 960))
        self.assertIsNone(f.decide(m(21.6, 21.5, False), 1000))       # a szünet is legalább 10 perc
        self.assertEqual(f.decide(m(21.6, 21.5, False), 1600), 22.0)
        self.assertEqual(f.decide(m(21.6, 22.0, False), 1725), 22.5)  # nem indult el: fél fokkal feljebb
        g = T.Fine(path)
        self.assertEqual((g.goal, g.sp, g.want), (21.7, 22.5, True))  # újraindítás után folytatja
        self.assertIsNone(g.decide(m(21.6, 20.0), 10))                # valaki a falon állította: ő nyer
        self.assertIsNone(g.goal)
        self.assertIsNone(T.Fine(path).goal)
        f.start(21.7, m(21.0), 0)
        self.assertIsNone(f.decide(m(21.0, 22.0, False, False), 60))  # kikapcsolták
        self.assertIsNone(f.goal)
        f.start(21.7, m(21.0), 0)
        ack, _ = T.apply(d.th(), {"id": 2, "temp": 21.5}, f, 0, sleep=lambda s: None)   # fél fokos kérés: a termosztát szabályoz
        self.assertEqual((ack["ok"], f.goal), (True, None))
        for goal in [x / 10 for x in range(161, 240)]:
            for f.want in (True, False):
                for f.up in (0, 1, 2):
                    f.goal, f.dn = goal, f.up
                    self.assertTrue(T.is_half(f.level()) and 16 <= f.level() <= 24 and abs(f.level() - goal) <= 1)
                    self.assertTrue(f.level() >= goal if f.want else f.level() < goal)

    def test_bridge_survives_outages(self):
        now, d, up, log, cmds = [1000.0], Dev(), [True], [], []

        class Net:
            def call(self, fn, body):
                if not up[0]:
                    raise OSError("nincs net")
                log.append((fn, body))
                return {"fast": False, "cmd": cmds.pop() if fn == "heat_poll" and cmds else None}
        f = T.Fine()
        b = T.Bridge(Net(), d.th(), clock=lambda: now[0], sleep=lambda s: None, fine=f)
        cmds.append({"id": 5, "temp": 21.7})
        b.step()
        self.assertEqual((d.calls, f.goal, log[-1][1]["p_ack"]["ok"], log[-1][1]["p"]["goal"]), ([22.0], 21.7, True, 21.7))
        up[0], d.room, now[0] = False, 21.8, now[0] + 950     # nincs internet, közben elérte a célt: akkor is leveszi
        self.assertRaises(OSError, b.step)
        self.assertEqual(d.calls, [22.0, 21.5])
        up[0], now[0] = True, now[0] + 40
        b.step()
        self.assertEqual((log[-2][1]["p"]["set_c"], log[-2][1]["p"]["why"], f.why), (21.5, "mert_ki", None))      # a net visszatértével a mérés is odaér

        real, push = b.api.call, [0]                          # a visszajelzés elveszik: újra elküldi, de nem állít újra

        def lossy(fn, body):
            if fn == "heat_push" and body["p_ack"] and not push[0]:
                push[0] = 1
                raise OSError("elveszett")
            return real(fn, body)
        b.api.call = lossy
        cmds.append({"id": 6, "temp": 22.5})
        self.assertRaises(OSError, b.step)
        n = len(d.calls)
        b.step()
        acks = [x[1]["p_ack"] for x in log if x[0] == "heat_push" and x[1]["p_ack"]]
        self.assertEqual((acks[-1]["id"], acks[-1]["ok"], len(d.calls), f.goal), (6, True, n, None))

        def dead():
            raise TimeoutError
        d.get_full_status, b.th.get = dead, lambda: d         # a termosztát nem válaszol: a kérésre hibát jelez, amint tud
        cmds.append({"id": 7, "temp": 21})
        now[0] += 100
        self.assertRaises(TimeoutError, b.step)
        self.assertFalse(b.ack["ok"])

    def test_predictive(self):
        """Előre lép mindkét irányban, a tanulás a valódi értékhez közelít, a pihenő újraindítás után is számít."""
        P = lambda room, sp, heat: {"room_c": room, "set_c": sp, "heat": heat, "power": True, "auto": False}
        # fűtés közben: a szoba még a célon áll, de a radiátorban lévő hő már elég
        m = T.Model(); f = T.Fine(None, m)
        m.est, m.rad = 21.45, 0.0
        f.start(21.5, P(21.4, 21.0, False), 0)
        self.assertEqual(f.sp, 21.5)                                    # alulról, a legkisebb fél fokkal
        m.rad = .1
        self.assertIsNone(f.decide(P(21.4, 21.5, True), 950))
        m.rad = .5
        self.assertIsNone(f.decide(P(21.4, 21.5, True), 850))           # 15 percen belül nem kapcsol le
        self.assertEqual((f.decide(P(21.4, 21.5, True), 950), f.why), (21.0, "elore_ki"))      # +0,1 előtt lekapcsol
        # szünetben: 21,5-ről hűl, már 21,4 előtt indul
        m.est, m.rad, m.u = 21.47, 0.0, [0.0] * m.dead
        self.assertIsNone(f.decide(P(21.5, 21.0, False), 1250))         # a 10 perces szünet még tart
        m.est = 21.405
        self.assertEqual((f.decide(P(21.5, 21.0, False), 1650), f.why), (21.5, "elore_be"))
        # tanulás egy ismert házon, zajos tizedes mérésből
        import random
        r, m, now, room, a, heat, end = random.Random(3), T.Model(), 1e6, 21.55, 0.0, False, 0
        m.learn, learn = (lambda: None), m.learn
        for _ in range(2 * 1440):
            m.add(round(room + r.gauss(0, .012), 1), heat, now)
            if heat and now >= end:
                heat = False
            elif not heat and room < 21.45:
                heat, end = True, now + 900
            a += (heat - a) * 60 / 1500
            room += (1.2 * a - .12) * 60 / 3600
            now += 60
        for _ in range(5):
            learn()
        self.assertLess(abs(m.g / m.c - 10), 1.5)
        self.assertLess(abs(m.g - 1.2), .45)
        m.add(21.5, False, 5e5)                                          # visszaállított óra: tiszta lap, nem áll le
        self.assertEqual(len(m.h), 1)
        # újraindítás: a régi, "at" nélküli fájl is jó; az újból a pihenő is visszajön
        import tempfile, json, time
        from pathlib import Path
        with tempfile.TemporaryDirectory() as d:
            c = Path(d) / "cel.json"
            old = {"goal": 21.5, "sp": 21.0, "want": False, "up": 0, "dn": 0, "until": 9e9, "was": 21.0}
            c.write_text(json.dumps(old))
            self.assertEqual(T.Fine(c).decide(P(21.4, 21.0, False), time.monotonic()), 21.5)
            c.write_text(json.dumps({**old, "at": time.time() - 60}))
            f = T.Fine(c)
            self.assertIsNone(f.decide(P(21.4, 21.0, False), time.monotonic()))
            self.assertEqual((f.goal, f.until), (21.5, 9e9))
            l = Path(d) / "tanul.json"
            l.write_text("{fél")
            self.assertEqual(T.Model(l).h, [])

    def test_learns_thermostat(self):
        """A legkisebb fél fokkal indít; ha a termosztát attól túl korán leáll vagy el sem indul, feljebb lép és megjegyzi."""
        P = lambda room, sp, heat: {"room_c": room, "set_c": sp, "heat": heat, "power": True, "auto": False}
        f = T.Fine()
        f.start(21.5, P(21.6, 21.5, False), 0)
        self.assertEqual(f.decide(P(21.4, 21.0, False), 1000), 21.5)
        self.assertIsNone(f.decide(P(21.4, 21.5, True), 1030))
        self.assertEqual(f.decide(P(21.5, 21.5, False), 1300), 22.0)     # 5 perc után magától leállt: tovább kell fűteni
        self.assertEqual(f.cut, 0)
        self.assertIsNone(f.decide(P(21.5, 22.0, True), 1330))
        self.assertEqual(f.decide(P(21.6, 22.0, True), 2000), 21.0)
        self.assertEqual(f.decide(P(21.4, 21.0, False), 3000), 22.0)     # megjegyezte: legközelebb egyből annyival
        f.cut = .2
        f.want, f.sp, f.ok, f.since = False, 21.0, {21.0}, 0
        self.assertEqual(f.decide(P(21.4, 21.0, False), 5000), 21.5)     # ha csak a cél + 0,2-nél állna le, elég a 21,5
        self.assertIsNone(f.decide(P(21.4, 21.5, False), 5060))
        self.assertEqual(f.decide(P(21.4, 21.5, False), 5130), 22.0)     # el sem indult
        self.assertEqual(f.go, .2)
        g = T.Fine()
        g.start(21.5, P(21.4, 21.0, False), 0)
        self.assertIsNone(g.decide(P(21.4, 21.5, True), 30))
        self.assertEqual(g.decide(P(21.5, 21.5, False), 1000), 21.0)     # 15 perc után magától leállt: jó így, vége a szakasznak

    def test_precise_half_goal_for_24h(self):
        from unittest import mock
        now, wall, d, cmds, log = [1000.0], [5e8], Dev(), [{"id": 1, "temp": 21.5, "fine": True, "hours": 24}], []

        class Net:
            def call(self, fn, body):
                log.append((fn, body))
                return {"fast": False, "cmd": cmds.pop() if fn == "heat_poll" and cmds else None}
        f = T.Fine()
        b = T.Bridge(Net(), d.th(), clock=lambda: now[0], sleep=lambda s: None, fine=f)
        with mock.patch.object(T.time, "time", lambda: wall[0]):
            b.step()
            self.assertEqual((d.calls, f.goal, f.until, log[-1][1]["p"]["goal"], log[-1][1]["p"]["until"]), ([], 21.5, 5e8 + 86400, 21.5, 500086400))
            for room, sp in ((21.5, 22.0), (21.6, 21.0), (21.5, 21.0), (21.4, 21.5)):   # 21,5-tel indul; ha attól nem fűt, 22,0
                d.room, now[0], wall[0] = room, now[0] + 950, wall[0] + 950
                b.step()
                self.assertEqual(d.t, sp, room)
            now[0], wall[0] = now[0] + 90000, wall[0] + 90000   # letelt: vissza sima 21,5-re, és ott is marad
            b.step()
            self.assertEqual((d.t, f.goal, "goal" in log[-2][1]["p"]), (21.5, None, False))
            n = len(d.calls)
            now[0] += 700
            b.step()
            self.assertEqual(len(d.calls), n)
        ack, _ = T.apply(d.th(), {"id": 2, "temp": 24, "fine": True}, f, 0, sleep=lambda s: None)
        self.assertFalse(ack["ok"])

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
        self.assertEqual([c[0] for c in calls], ["heat_push", "heat_poll"])
        now[0] += 4
        self.assertEqual(b.step(), T.FAST_S)                       # nyitott ablak: sűrűbben, de új mérés nélkül
        self.assertEqual(len(calls), 3)
        b.step()
        self.assertEqual((d.calls, calls[-1][0], calls[-1][1]["ok"]), ([22.0], "heat_push", True))

    def test_sql_is_narrow(self):
        self.assertIn("set search_path = ''", SQL)
        self.assertEqual(set(re.findall(r"grant ([^;]+) to anon;", SQL)), {"execute on function public.heat_push(text, jsonb, jsonb)", "execute on function public.heat_poll(text)", "execute on function public.heat_poll(text, integer)"})
        self.assertIn("pink not in ('M1', 'H1')", OLD)
        self.assertIn("share_ok()", OLD)


if __name__ == "__main__":
    unittest.main()
