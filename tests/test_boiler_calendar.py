"""A naptárhoz kötött bojler-módok (ki / auto / terv) döntései, hamis Tuya- és Supabase-klienssel."""
from datetime import datetime, timedelta, timezone

import pytest

from f27 import boiler_test as bt

NOW = datetime(2026, 12, 7, 10, 30, tzinfo=timezone.utc)   # 11:30 Budapest


class FakeSB:
    def __init__(self, rows, fresh=True):
        self.rows, self.inserted = rows, []
        ts = (NOW - timedelta(minutes=10 if fresh else 600)).isoformat()
        self.sync = [{"source": "airbnb", "synced_at": ts}, {"source": "booking", "synced_at": ts}]

    def select(self, table, cols="*", **f):
        if table == "devices":
            return [{"pink": "X7", "tuya_device_id": "d", "meta": {"cur_power": {"scale": 1}}}]
        if table == "bookings":
            return self.rows
        if table == "calendar_sync":
            return self.sync
        return []

    def insert(self, table, rows):
        self.inserted += rows


class FakeTC:
    def __init__(self, on):
        self.on, self.cmds = on, []

    def get(self, path):
        if path.endswith("/status"):
            return [{"code": "switch", "value": self.on}, {"code": "cur_power", "value": 18000 if self.on else 0}]
        return {"online": True}

    def request(self, method, path, body=None):
        v = body["commands"][0]["value"]
        self.cmds.append(v)
        self.on = v


def run(monkeypatch, tmp_path, action, rows, on, fresh=True):
    sb, tc = FakeSB(rows, fresh), FakeTC(on)
    monkeypatch.setattr(bt.SupabaseRest, "from_env", staticmethod(lambda: sb))
    monkeypatch.setattr(bt.TuyaClient, "from_env", staticmethod(lambda: tc))
    monkeypatch.setattr(bt, "password_from_env", lambda: "pw")
    monkeypatch.setattr(bt, "write_encrypted_json", lambda *a: None)
    monkeypatch.setattr(bt, "datetime", type("D", (datetime,), {"now": staticmethod(lambda tz=None: NOW)}))
    monkeypatch.setattr(bt.time, "sleep", lambda s: None)
    monkeypatch.setenv("BOILER_ACTION", action)
    monkeypatch.setenv("BOILER_TEST_CONFIRM", "IGEN")
    rc = bt.main()
    return rc, tc.cmds


LEFT = [{"source": "airbnb", "kind": "reservation", "start_date": "2026-12-04", "end_date": "2026-12-07"},
        {"source": "airbnb", "kind": "reservation", "start_date": "2026-12-09", "end_date": "2026-12-12"}]
SAME_DAY = LEFT + [{"source": "booking", "kind": "blocked", "start_date": "2026-12-07", "end_date": "2026-12-08"}]


def test_ki_after_checkout(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "ki", LEFT, True) == (0, [False])


def test_ki_refuses_same_day_arrival(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "ki", SAME_DAY, True)[1] == []


def test_ki_refuses_stale_calendar(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "ki", LEFT, True, fresh=False)[1] == []


def test_auto_turns_on_for_new_booking(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "auto", SAME_DAY, False) == (0, [True])


def test_auto_idle_when_empty(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "auto", LEFT, False)[1] == []


def test_auto_on_when_stale(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "auto", LEFT, False, fresh=False)[1] == [True]


def test_terv_never_switches(monkeypatch, tmp_path):
    monkeypatch.delenv("BOILER_TEST_CONFIRM", raising=False)
    assert run(monkeypatch, tmp_path, "terv", SAME_DAY, False)[1] == []
