import unittest

from f27.device_delete import pick


def row(name, verdict="torolheto", online=False, used=None, home="O2B"):
    return {"id": name, "home": home, "name": name, "product": "x", "verdict": verdict, "online": online, "used": used}


class PickTest(unittest.TestCase):
    def test_only_approved_and_still_deletable(self):
        rows = [row("a"), row("b", "el", True), row("c", "hasznalt", False, "O2B C5"), row("d"), row("d"), row("e")]
        ap = [{"home": "O2B", "name": n, "product": "x"} for n in ("a", "b", "c", "d", "nincs")]
        ok, skip = pick(ap, rows)
        self.assertEqual([r["id"] for r in ok], ["a"])
        self.assertEqual(len(skip), 4)

    def test_other_home_not_matched(self):
        ok, _ = pick([{"home": "O2B", "name": "a", "product": "x"}], [row("a", home="F27")])
        self.assertEqual(ok, [])
