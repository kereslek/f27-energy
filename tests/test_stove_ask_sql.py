"""040_stove_ask.sql őrei: a kérdést csak a tulaj látja és válaszolja meg; a telepítő nem rontja el a vendéglinket."""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SQL = (ROOT / "supabase/migrations/040_stove_ask.sql").read_text(encoding="utf-8")
WF = (ROOT / ".github/workflows/stove-edge-deploy.yml").read_text(encoding="utf-8")


class StoveAskTest(unittest.TestCase):
    def test_owner_only(self):
        body = SQL[SQL.index("function public.stove_answer("):]
        self.assertIn("my_role() is distinct from 'owner'", body)
        self.assertIn("revoke all on function public.stove_answer(bigint, boolean) from public, anon;", SQL)
        self.assertIn("if public.my_role() = 'owner' then", SQL)
        self.assertIn("coalesce(p_set, true) or not public.share_full()", SQL)

    def test_deploy_order(self):
        at = [WF.index(f"migrations/{n}_") for n in ("029", "030", "039", "040")]
        self.assertEqual(at, sorted(at))


if __name__ == "__main__":
    unittest.main()
