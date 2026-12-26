import unittest

from f27.ac_off import turn_off
from f27.tuya import TuyaError


class Fake:
    def __init__(self, fail=()):
        self.fail, self.sent = fail, []

    def request(self, method, path, params=None, body=None):
        if method == "POST":
            self.sent.append((path, body))
        if any(f in path for f in self.fail):
            raise TuyaError(path, 1, "x")
        return True


class AcOffTest(unittest.TestCase):
    def test_one_command_only(self):
        tc = Fake()
        self.assertTrue(turn_off(tc, "ac", "ir")["sent"])
        self.assertEqual([b["commands"][0]["code"] for _, b in tc.sent], ["PowerOff"])

    def test_fallback_and_dry(self):
        tc = Fake(["/commands"])
        self.assertTrue(turn_off(tc, "ac", "ir")["sent"])
        self.assertEqual(tc.sent[-1][1], {"code": "power", "value": 0})
        self.assertFalse(turn_off(Fake(["/command"]), "ac", "ir")["sent"])
        dry = Fake()
        turn_off(dry, "ac", "ir", dry=True)
        self.assertEqual(dry.sent, [])
