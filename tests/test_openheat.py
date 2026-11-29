from datetime import datetime, timedelta, timezone

from f27 import openheat as oh

U = timezone.utc
T0 = datetime(2026, 11, 29, 10, 0, tzinfo=U)


def m(x):
    return T0 + timedelta(minutes=x)


NAMES = oh._windows(False)


def test_basic_episode_and_merge():
    contacts = {"9": [(m(0), False), (m(10), True), (m(29), False), (m(30), True), (m(40), False)]}
    power = {"X5": [(m(-5), 1000.0), (m(10), 3000.0)]}
    eps = oh.episodes(contacts, power, m(0), m(60), NAMES)
    assert len(eps) == 1                                  # a 1 perces szünet összevonva
    e = eps[0]
    assert e["start"] == m(10) and e["end"] == m(40)
    assert e["minutes"] == 29 and e["windows"] == ["Nagy szoba bal ablak"]
    assert abs(e["kwh"] - 3 * 29 / 60) < 0.01
    assert e["ft"] == round(3 * 29 / 60 * oh.STOVE_FT)


def test_no_heat_no_episode_and_short_ignored():
    contacts = {"10": [(m(5), True), (m(30), False)], "9": [(m(40), True), (m(40.3), False)]}
    power = {"X5": [(m(0), 7.0), (m(39), 3000.0)]}
    assert oh.episodes(contacts, power, m(0), m(60), NAMES) == []


def test_ongoing_and_kitchen_excluded():
    contacts = {"7": [(m(0), True)], "8": [(m(20), True)]}
    power = {"X9": [(m(0), 800.0)]}
    eps = oh.episodes(contacts, power, m(0), m(30), NAMES)
    assert len(eps) == 1 and eps[0]["end"] is None and eps[0]["pinks"] == ["8"]
    assert "még tart" in oh.describe(eps[0]) and "klíma" in oh.describe(eps[0])
    assert oh.lines(eps)[-2].startswith("Összesen 1 alkalom")


class FakeSB:
    def __init__(self, logs=()):
        self.logs = list(logs)
        self.inserted = []

    def select(self, table, cols="*", **f):
        if table == "alert_settings":
            return [{"config": {}}]
        if table == "devices":
            return [{"pink": "X5", "meta": {"cur_power": {"scale": 1}}}]
        if table == "device_status":
            if f.get("offset", "0") != "0":
                return []
            return [{"pink": "9", "ts": m(10).isoformat(), "status": {"doorcontact_state": True}},
                    {"pink": "9", "ts": m(40).isoformat(), "status": {"doorcontact_state": False}}]
        if table == "tuya_log":
            if f.get("offset", "0") != "0":
                return []
            return [{"pink": "X5", "ts": m(0).isoformat(), "code": "cur_power", "value": 30000}]
        if table == "alert_log":
            return self.logs
        return []

    def insert(self, table, rows):
        self.inserted += rows


def test_run_pushes_once_and_dedups():
    sent = []
    env = {"NTFY_TOPIC": "x"}
    sb = FakeSB()
    r = oh.run_openheat(sb, now=m(90), environ=env, senders={"push": lambda msg, e: sent.append(msg)})
    assert r["sent"] == 1 and len(sent) == 1 and "nyitott ablak" in sent[0]["title"]
    assert sb.inserted and sb.inserted[0]["rule_key"].startswith("open_heat_log:")
    sb2 = FakeSB(logs=[{"rule_key": sb.inserted[0]["rule_key"], "ts": m(90).isoformat(), "kind": "fired"}])
    r2 = oh.run_openheat(sb2, now=m(100), environ=env, senders={"push": lambda msg, e: sent.append(msg)})
    assert r2["sent"] == 0 and len(sent) == 1


def test_live_alert_suppresses_retro_push():
    sent = []
    sb = FakeSB(logs=[{"rule_key": "open_heat:9", "ts": m(25).isoformat(), "kind": "fired"}])
    r = oh.run_openheat(sb, now=m(90), environ={"NTFY_TOPIC": "x"}, senders={"push": lambda msg, e: sent.append(msg)})
    assert r["sent"] == 0 and not sent
