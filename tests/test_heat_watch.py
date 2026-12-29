"""O2B Linux gép hallgatása: 8 óra után egy levél, visszatéréskor még egy, ismétlés nélkül."""
import unittest
from datetime import datetime, timedelta, timezone

from f27.heat_watch import run_heat_watch

NOW = datetime(2026, 12, 29, 12, tzinfo=timezone.utc)
ENV = {"SMTP_HOST": "x", "ALERT_EMAIL_TO": "a@b"}


class FakeSb:
    def __init__(self, last): self.last, self.log = last, []
    def select(self, table, cols="*", **f):
        if table == "device_latest": return [{"ts": self.last.isoformat()}] if self.last else []
        return self.log[-1:]
    def insert(self, table, rows): self.log += rows


class HeatWatch(unittest.TestCase):
    def test_cycle(self):
        sb, mails = FakeSb(NOW - timedelta(hours=7, minutes=59)), []
        run = lambda t: run_heat_watch(sb, t, ENV, lambda m, e: mails.append(m["subject"]))["sent"]
        self.assertFalse(run(NOW))
        self.assertTrue(run(NOW + timedelta(minutes=1)))
        self.assertFalse(run(NOW + timedelta(hours=9)))
        sb.last = NOW + timedelta(hours=10)
        self.assertTrue(run(NOW + timedelta(hours=10, minutes=5)))
        self.assertFalse(run(NOW + timedelta(hours=11)))
        self.assertTrue(run(NOW + timedelta(hours=18)))
        self.assertEqual(len(mails), 3)
        self.assertIn("8 órája", mails[0]); self.assertIn("újra", mails[1])

    def test_failures(self):
        def bad(m, e): raise OSError("titkos hoszt")
        sb = FakeSb(NOW - timedelta(hours=20))
        r = run_heat_watch(sb, NOW, ENV, bad)
        self.assertTrue(r["error"]); self.assertEqual(sb.log, []); self.assertNotIn("titkos", r["note"])
        self.assertTrue(run_heat_watch(sb, NOW, {})["error"])
        self.assertFalse(run_heat_watch(FakeSb(None), NOW, ENV)["error"])


if __name__ == "__main__":
    unittest.main()
