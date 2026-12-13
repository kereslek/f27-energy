"""Elemcsere-előrejelzés (f27/battery.py): merülési görbék, csereészlelés, egyszeri push."""

import unittest
from datetime import date, datetime, timedelta, timezone

from f27 import battery as B

D0 = date(2026, 11, 1)


def feed(points, kind="pct", row=None):
    """points: [(nap, érték)] -> a battery_status sor a napi frissítések után."""
    row = row or {"pink": "x"}
    for day, v in points:
        row = B.update(row, kind, v, D0 + timedelta(days=day))
    return row


class ReadingTest(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual(B.reading({"battery_percentage": 83}), ("pct", 83))
        self.assertEqual(B.reading({"battery_state": "low"}), ("state", "low"))
        self.assertIsNone(B.reading({"va_temperature": 215}))
        self.assertEqual(B.reading({"battery_percentage": 140}), ("pct", 100))


class PercentTest(unittest.TestCase):
    def test_linear_drain_above_knee(self):
        # 1 %/nap 90-ről, 10 napig: a térd fölött a mért ütem legfeljebb a profil kétszerese (RATE_CAP,
        # 2 * 90/365 = 0,49 %/nap), mert a gombelem rövid esése gyakran visszajön (2026.12.13)
        row = feed([(d, 90 - d) for d in range(0, 11)])
        fc = B.forecast(row, "CR2032", True, D0 + timedelta(days=10))
        self.assertEqual(fc["basis"], "mért merülés, tompítva")
        self.assertEqual(fc["level"], "ok")
        self.assertTrue(80 <= fc["eta_lo"] <= 138 <= fc["eta_hi"], fc)


    def test_below_knee_uses_recent_rate(self):
        row = feed([(0, 40), (5, 38), (10, 30), (13, 22)])
        fc = B.forecast(row, "AAA", True, D0 + timedelta(days=13))
        self.assertIn(fc["level"], ("due14", "due30"))
        self.assertLessEqual(fc["eta_lo"], 14)

    def test_dead_and_offline(self):
        self.assertEqual(B.forecast(feed([(0, 1)]), "CR2032", True, D0)["level"], "dead")
        self.assertEqual(B.forecast(feed([(0, 18)]), "CR2032", False, D0)["level"], "dead")

    def test_no_decline_falls_back_to_profile(self):
        row = feed([(0, 100), (5, 100)])
        fc = B.forecast(row, "CR2032", True, D0 + timedelta(days=5))
        self.assertEqual(fc["basis"], "elemprofil")
        self.assertEqual(fc["level"], "ok")

    def test_outlier_does_not_trigger(self):
        # egy kiugró 55-ös jelentés 80-as sorban (Theil-Sen: a medián meredekség számít)
        row = feed([(0, 82), (3, 81), (6, 55), (9, 80), (12, 79)])
        fc = B.forecast(row, "CR2032", True, D0 + timedelta(days=12))
        self.assertEqual(fc["level"], "ok")


class ReplacementTest(unittest.TestCase):
    def test_pct_jump_resets_and_learns(self):
        # élettartamot csak ismert betételi naptól tanul (2026.12.13)
        row = feed([(0, 100), (100, 40), (200, 9), (210, 100)], row={"pink": "x", "changed_at": D0.isoformat()})
        self.assertEqual(row["changed_at"], (D0 + timedelta(days=210)).isoformat())
        self.assertEqual(row["lifetimes"], [210])
        self.assertEqual(len(row["samples"]), 1)

    def test_state_low_to_high_is_replacement(self):
        row = feed([(0, "high"), (90, "middle"), (130, "low"), (140, "high")], kind="state",
                   row={"pink": "x", "changed_at": D0.isoformat()})
        self.assertEqual(row["changed_at"], (D0 + timedelta(days=140)).isoformat())
        self.assertEqual(row["lifetimes"], [140])

    def test_one_sample_per_day(self):
        row = feed([(0, 90), (0, 88), (0, 89)])
        self.assertEqual(row["samples"], [[D0.isoformat(), 88]])


class StateTest(unittest.TestCase):
    def test_levels(self):
        today = D0 + timedelta(days=100)
        low = feed([(100, "low")], kind="state")
        self.assertEqual(B.forecast(low, "AAA", True, today)["level"], "due14")
        self.assertEqual(B.forecast(low, "AAA", False, today)["level"], "dead")
        high_unknown = feed([(100, "high")], kind="state")
        self.assertEqual(B.forecast(high_unknown, "AAA", True, today)["level"], "ok")

    def test_offline_is_its_own_level(self):
        today = D0 + timedelta(days=10)
        self.assertEqual(B.forecast({"samples": []}, "AAA", False, today)["level"], "offline")
        mid = feed([(10, "middle")], kind="state")
        self.assertEqual(B.forecast(mid, "AAA", False, today)["level"], "offline")
        self.assertEqual(B.eta_text(B.forecast(mid, "AAA", False, today), today), "nem jelentkezik, valószínűleg elem kell")

    def test_learned_life_from_change(self):
        # 150 napos tanult élettartam, a csere 120 napja volt: 0,85*150-120 = 7,5 -> 14 napon belül
        row = feed([(0, "high")], kind="state")
        row["changed_at"] = D0.isoformat()
        row["lifetimes"] = [150]
        row = B.update(row, "state", "high", D0 + timedelta(days=120))
        fc = B.forecast(row, "AAA", True, D0 + timedelta(days=120))
        self.assertEqual((fc["level"], fc["basis"]), ("due14", "tanult élettartam"))


class PlanTest(unittest.TestCase):
    DEVS = {"8": {"label": "Kis szoba ablak", "chem": "CR2032", "count": 1},
            "T3": {"label": "Hőmérő, hálószoba", "chem": "AAA", "count": 2}}

    def test_push_once_per_level(self):
        latest = {"8": {"online": True, "status": {"battery_percentage": 1}},
                  "T3": {"online": True, "status": {"battery_state": "low"}}}
        ups, pushes = B.plan(self.DEVS, latest, {}, D0)
        self.assertEqual(sorted((p["pink"], p["level"]) for p in pushes), [("8", "dead"), ("T3", "due14")])
        rows = {r["pink"]: r for r in ups}
        ups2, pushes2 = B.plan(self.DEVS, latest, rows, D0)
        self.assertEqual(pushes2, [])                  # ugyanazon a napon nem push-ol újra
        ups3, pushes3 = B.plan(self.DEVS, latest, {r["pink"]: r for r in ups2}, D0 + timedelta(days=1))
        self.assertEqual([(p["pink"], p["level"]) for p in pushes3], [("8", "dead")])   # a 14 napos nem ismétlődik
        title, text = B.push_text(pushes[0])
        self.assertIn("Kis szoba ablak", text if pushes[0]["pink"] == "8" else B.push_text(pushes[1])[1])

    def test_offline_without_reading_no_push(self):
        latest = {"T3": {"online": False, "status": {"va_temperature": 200}}}
        ups, pushes = B.plan(self.DEVS, latest, {}, D0)
        self.assertEqual([(r["pink"], r["level"]) for r in ups], [("T3", "offline")])
        self.assertEqual(pushes, [])
        self.assertTrue(B.digest_lines(ups, D0)[0].startswith("!! Hőmérő, hálószoba: nem jelentkezik"))

    def test_dead_push_schedule(self):
        """Lemerült elem: 10 napig naponta (max 10), utána hetente, az első után 40 napig; aztán csend."""
        latest = {"8": {"online": True, "status": {"battery_percentage": 1}}}
        rows, days = {}, []
        for d in range(0, 60):
            ups, pushes = B.plan({"8": self.DEVS["8"]}, latest, rows, D0 + timedelta(days=d))
            rows = {r["pink"]: r for r in ups}
            if pushes:
                days.append(d)
        self.assertEqual(days[:10], list(range(10)))
        self.assertEqual(days[10:], [16, 23, 30, 37])
        self.assertEqual(len(days), 14)

    def test_dead_counter_resets_on_replacement(self):
        latest = {"8": {"online": True, "status": {"battery_percentage": 1}}}
        rows = {}
        for d in range(0, 45):
            ups, _ = B.plan({"8": self.DEVS["8"]}, latest, rows, D0 + timedelta(days=d))
            rows = {r["pink"]: r for r in ups}
        new = {"8": {"online": True, "status": {"battery_percentage": 100}}}
        ups, pushes = B.plan({"8": self.DEVS["8"]}, new, rows, D0 + timedelta(days=46))
        self.assertEqual(pushes, [])
        self.assertEqual(ups[0]["notified"], {})       # csere: tiszta lap
        dead = {"8": {"online": True, "status": {"battery_percentage": 2}}}
        ups, pushes = B.plan({"8": self.DEVS["8"]}, dead, {"8": ups[0]}, D0 + timedelta(days=300))
        self.assertEqual([p["level"] for p in pushes], ["dead"])

    def test_digest_only_due_within_30(self):
        rows = [{"pink": "1", "label": "A", "level": "ok", "eta_lo": 90, "eta_hi": 120},
                {"pink": "2", "label": "B", "level": "due30", "eta_lo": 20, "eta_hi": 35},
                {"pink": "3", "label": "C", "level": "dead", "eta_lo": 0, "eta_hi": 0}]
        lines = B.digest_lines(rows, D0)
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith("!! C"))
        self.assertIn("kb. 20-35 nap", lines[1])


class RunTest(unittest.TestCase):
    class FakeSB:
        def __init__(self, latest, rows=None, settings=None):
            self.latest, self.rows, self.settings, self.upserted = latest, rows or [], settings, []

        def select(self, table, cols, **kw):
            return {"battery_status": self.rows, "device_latest": self.latest,
                    "alert_settings": self.settings or []}[table]

        def upsert(self, table, rows, on_conflict=None):
            self.upserted += rows

    def test_run_pushes_with_channel(self):
        sent = []
        sb = self.FakeSB([{"pink": "8", "online": True, "status": {"battery_percentage": 1}}])
        cfg = {"battery": {"contact": {"type": "CR2032"}},
               "devices": [{"pink": "8", "role": "contact", "label": "Kis szoba ablak"}]}
        env = {"NTFY_TOPIC": "teszt"}
        res = B.run_battery(sb, now=datetime(2026, 11, 14, 18, tzinfo=timezone.utc), environ=env,
                            senders={"push": lambda m, e: sent.append(m)}, cfg=cfg)
        self.assertEqual((res["dead"], res["pushed"]), (1, 1))
        self.assertEqual(sb.upserted[0]["notified"].get("dead"), "2026-11-14")
        self.assertIn("Kis szoba ablak", sent[0]["body"])

    def test_old_table_without_offline_level(self):
        from f27.supa import SupabaseError

        class SB(self.FakeSB):
            def upsert(self, table, rows, on_conflict=None):
                if any(r["level"] == "offline" for r in rows):
                    raise SupabaseError(400, "23514", "check")
                self.upserted += rows
        sb = SB([{"pink": "T1", "online": False, "status": {}}])
        cfg = {"battery": {"thermo": {"type": "AAA", "count": 2}}, "devices": [{"pink": "T1", "role": "thermo"}]}
        res = B.run_battery(sb, environ={}, cfg=cfg)
        self.assertFalse(res["error"], res)
        self.assertEqual(sb.upserted[0]["level"], "unknown")

    def test_missing_table_is_quiet(self):
        from f27.supa import SupabaseError

        class SB(self.FakeSB):
            def select(self, table, cols, **kw):
                raise SupabaseError(404, "PGRST205", "nincs")
        cfg = {"battery": {"contact": {"type": "CR2032"}}, "devices": [{"pink": "8", "role": "contact"}]}
        res = B.run_battery(SB([]), environ={}, cfg=cfg)
        self.assertFalse(res["error"])
        self.assertIn("008_battery.sql", res["note"])


class BatteryEmailTest(unittest.TestCase):
    class SB:
        def __init__(self, rows):
            self.rows, self.log = rows, []

        def select(self, table, cols, **kw):
            if table == "alert_log":
                return [x for x in self.log if x["rule_key"] == kw.get("rule_key", "")[3:]]
            return self.rows

        def insert(self, table, rows):
            self.log += rows

    ENV = {"SMTP_HOST": "smtp.pelda.hu", "ALERT_EMAIL_TO": "a@pelda.hu"}

    def test_once_a_day_after_20(self):
        sb, sent = self.SB([{"pink": "T3", "label": "Hőmérő, hálószoba", "level": "dead", "eta_lo": 0, "eta_hi": 0}]), []
        snd = lambda m, e: sent.append(m)
        B.battery_email(sb, datetime(2026, 11, 14, 18, 0, tzinfo=timezone.utc), self.ENV, snd)    # 19:00 Budapest
        self.assertEqual(sent, [])
        B.battery_email(sb, datetime(2026, 11, 14, 19, 5, tzinfo=timezone.utc), self.ENV, snd)    # 20:05
        B.battery_email(sb, datetime(2026, 11, 14, 21, 0, tzinfo=timezone.utc), self.ENV, snd)    # ugyanaznap
        self.assertEqual(len(sent), 1)
        self.assertIn("ELEMCSERE", sent[0]["subject"])
        self.assertIn("lemerült", sent[0]["email_body"])
        B.battery_email(sb, datetime(2026, 11, 15, 19, 5, tzinfo=timezone.utc), self.ENV, snd)    # másnap is
        self.assertEqual(len(sent), 2)

    def test_no_mail_when_nothing_due(self):
        sb, sent = self.SB([{"pink": "T1", "label": "x", "level": "ok", "eta_lo": 90, "eta_hi": 120}]), []
        B.battery_email(sb, datetime(2026, 11, 14, 19, 5, tzinfo=timezone.utc), self.ENV, lambda m, e: sent.append(m))
        self.assertEqual(sent, [])


if __name__ == "__main__":
    unittest.main()


def test_esti_doboz_szint_es_napok():
    """2026.11.21: az ELEMCSERE doboz a szintet is mutatja (százalék, vagy a hőmérőnél szint és „% nincs”)."""
    from datetime import date
    from f27.battery import digest_lines
    rows = [{"pink": "T3", "label": "Hőmérő, hálószoba", "level": "due14", "eta_lo": 5, "eta_hi": 12, "value": "low", "kind": "state"},
            {"pink": "M1", "label": "Mozgásérzékelő", "level": "due30", "eta_lo": 20, "eta_hi": 30, "value": "14", "kind": "pct"}]
    out = digest_lines(rows, date(2026, 11, 21))
    assert "alacsony szint (% nincs) · kb. 5-12 nap" in out[0]
    assert "14% · kb. 20-30 nap" in out[1]


def test_uniform_rows_new_offline_device():
    """Új, offline eszköz hiányos sora mellett is egyforma kulcsok (különben PGRST102, 2026.11.21)."""
    from f27.battery import uniform_rows
    full = {"pink": "T1", "kind": "state", "value": "high", "samples": [1], "lifetimes": [], "notified": {}, "level": "ok"}
    new = {"pink": "T8", "level": "offline", "notified": {}}
    out = uniform_rows([full, new])
    assert set(out[0]) == set(out[1]) == set(full)
    assert out[1]["samples"] == [] and out[1]["lifetimes"] == [] and out[1]["kind"] is None
    assert out[0]["samples"] == [1]


def test_cr2032_short_dip_is_damped():
    """Rövid (3 hétnél rövidebb) előzményben egy hirtelen esés tompítva számít."""
    from f27.battery import forecast
    today = date(2026, 12, 13)
    samples = [["2026-12-01", 67], ["2026-12-04", 66], ["2026-12-08", 60], ["2026-12-13", 53]]
    f = forecast({"kind": "pct", "samples": samples}, "CR2032", True, today)
    assert f["level"] == "ok" and f["basis"] == "mért merülés, tompítva" and f["eta_lo"] > 30
    g = forecast({"kind": "pct", "samples": samples, "changed_at": "2025-12-01"}, "CR2032", True, today)
    assert g["eta_lo"] > f["eta_lo"] and g["eta_lo"] >= 60


def test_cr2032_below_knee_not_damped():
    from f27.battery import forecast
    today = date(2026, 12, 13)
    samples = [["2026-12-01", 29], ["2026-12-07", 22], ["2026-12-13", 15]]
    f = forecast({"kind": "pct", "samples": samples}, "CR2032", True, today)
    assert f["basis"] == "mért merülés" and f["level"] == "due14"


def test_installed_hint_sets_changed_at():
    from f27.battery import plan
    devs = {"6": {"label": "Tároló", "chem": "CR2032", "count": 1, "installed": "2025-12-01"}}
    latest = {"6": {"online": True, "status": {"battery_percentage": 53}}}
    up, _ = plan(devs, latest, {}, date(2026, 12, 13))
    assert up[0]["changed_at"] == "2025-12-01"


def test_cr2032_sustained_drop_not_damped():
    """A tároló 6-osa, 11.14-12.13: egyenletesen 80 -> 53%; ez valódi ütem, nem tompítjuk."""
    from f27.battery import forecast
    today = date(2026, 12, 13)
    samples = [[(date(2026, 11, 14) + timedelta(days=i)).isoformat(), round(80 - 0.9 * i)] for i in range(30)]
    f = forecast({"kind": "pct", "samples": samples, "changed_at": "2025-12-01"}, "CR2032", True, today)
    assert f["basis"] == "mért merülés" and f["level"] == "due30", f


def test_no_lifetime_learned_without_known_start():
    """A 8-as ablak cseréje (2026.12.13): a mérés kezdete óta eltelt 29 nap nem élettartam."""
    from f27.battery import update, forecast
    row = {"samples": [["2026-11-14", 5], ["2026-12-12", 1]], "kind": "pct"}
    row = update(row, "pct", 100, date(2026, 12, 13))
    assert row["changed_at"] == "2026-12-13" and row["lifetimes"] == []
    old = dict(row, lifetimes=[29])                       # a táblában maradt régi, hibás tanulás
    assert forecast(old, "CR2032", True, date(2026, 12, 13))["level"] == "ok"
