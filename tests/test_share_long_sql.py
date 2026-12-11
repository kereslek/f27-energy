"""022_share_long.sql őrei: a hosszú bemutató link is csak olvas, egy eszközhöz kötött, csak a tulaj
készíthet (vagy a titkos kulccsal futó, csak lenyomatot kapó workflow), és legfeljebb 30 napig él."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SQL = (ROOT / "supabase/migrations/022_share_long.sql").read_text(encoding="utf-8")
PY = (ROOT / "f27/share_link.py").read_text(encoding="utf-8")
WF = (ROOT / ".github/workflows/share-link.yml").read_text(encoding="utf-8")


class ShareLongTest(unittest.TestCase):
    def test_duration_capped(self):
        self.assertIn("duration <= interval '30 days'", SQL)
        self.assertIn("p_hours between 1 and 720", SQL)
        self.assertIn("default interval '59 minutes 59 seconds'", SQL)

    def test_open_still_device_bound(self):
        body = SQL[SQL.index("function public.share_open("):]
        body = body[:body.index("$$;")]
        self.assertIn("expires_at = now() + l.duration", body)
        self.assertIn("session_hash is distinct from public.share_sess()", body)
        self.assertIn("'taken'", body)

    def test_grants(self):
        anon = re.findall(r"grant execute on function public\.(\w+)\([^)]*\) to anon;", SQL)
        self.assertEqual(anon, ["share_open"])
        for fn in ("share_create", "share_list"):
            self.assertRegex(SQL, rf"revoke all on function public\.{fn}\([^)]*\) from public, anon;")
            body = SQL[SQL.index(f"function public.{fn}("):]
            self.assertIn("'owner'", body[:body.index("$$;")])
        for m in re.finditer(r"create or replace function public\.(\w+)\([^)]*\)[^$]*?\$\$", SQL, re.S):
            if "security definer" in m.group(0):
                self.assertIn("set search_path = ''", m.group(0), m.group(1))

    def test_workflow_gets_hash_only(self):
        self.assertIn("token_hash", WF)
        self.assertNotRegex(WF, r"inputs\.token\b")
        self.assertIn(r'[0-9a-f]{64}', PY)
        self.assertNotIn("print(h", PY)
        self.assertIn("1 <= days <= 30", PY)


if __name__ == "__main__":
    unittest.main()
