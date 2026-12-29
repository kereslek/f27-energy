"""039_share_group.sql őrei: a közös vendéglink csak olvas, a létrehozástól él, eszközszám-korlátos."""
import re
import unittest
from pathlib import Path

SQL = (Path(__file__).resolve().parents[1] / "supabase/migrations/039_share_group.sql").read_text(encoding="utf-8")


def body(fn):
    b = SQL[SQL.index(f"function public.{fn}("):]
    return b[:b.index("$$;")]


class ShareGroupTest(unittest.TestCase):
    def test_limits(self):
        self.assertIn("max_devices between 1 and 50 and (max_devices = 1 or expires_at is not null)", SQL)
        self.assertIn("p_hours not between 1 and 720", body("share_create_group"))
        self.assertIn("'full'", body("share_open"))
        self.assertIn("for update", body("share_open"))      # két egyszerre belépő sem lépi túl a korlátot

    def test_owner_only(self):
        for fn in ("share_create_group", "share_devices"):
            self.assertIn("'owner'", body(fn))
            self.assertRegex(SQL, rf"revoke all on function public\.{fn}\([^)]*\) from public, anon;")
        self.assertIn("coalesce(p_set, true) or not public.share_full()", body("stove_target"))

    def test_anon_reads_only(self):
        fns = set(re.findall(r"grant execute on function public\.(\w+)\([^)]*\) to [^;]*anon", SQL))
        self.assertEqual(fns, {"share_ok", "share_full", "share_open", "share_close", "stove_target", "device_scales"})
        self.assertEqual(re.findall(r"grant select [^;]*? on public\.(\w+) to anon", SQL), ["metrics_hourly"])
        self.assertNotRegex(SQL, r"grant (insert|update|delete|all)")
        self.assertIn("revoke all on public.share_sessions from public, anon, authenticated", SQL)
        self.assertNotIn("tuya_device_id", SQL)


if __name__ == "__main__":
    unittest.main()
