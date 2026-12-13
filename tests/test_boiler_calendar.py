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
            if f.get("pink") == "eq.P":
                return [{"pink": "P", "tuya_device_id": "p"}]
            if f.get("pink") == "eq.X5":
                return [{"pink": "X5", "tuya_device_id": "x5"}]
            return [{"pink": "X7", "tuya_device_id": "d", "meta": {"cur_power": {"scale": 1}}}]
        if table == "bookings":
            return self.rows
        if table == "calendar_sync":
            return self.sync
        return []

    def insert(self, table, rows):
        self.inserted += rows


class Clock:
    t = 1000.0


class FakeTC:
    def __init__(self, on, stove=(True, True, False)):
        self.on, self.cmds, self.log = on, [], []
        self.stove = {f"switch_{i + 1}": v for i, v in enumerate(stove)}

    def get(self, path):
        if path.endswith("/status"):
            if "/devices/p/" in path:
                return [{"code": c, "value": v} for c, v in self.stove.items()]
            if "/devices/x5/" in path:
                return [{"code": "cur_power", "value": 10000 * sum(1 for v in self.stove.values() if v)}]
            return [{"code": "switch", "value": self.on}, {"code": "cur_power", "value": 18000 if self.on else 0}]
        return {"online": True}

    def request(self, method, path, body=None):
        c = body["commands"][0]
        self.log.append((Clock.t, path.split("/")[4], c["code"], c["value"]))
        if "/devices/p/" in path:
            self.stove[c["code"]] = c["value"]
        else:
            self.cmds.append(c["value"])
            self.on = c["value"]


def run(monkeypatch, tmp_path, action, rows, on, fresh=True, now=None, stove=(True, True, False)):
    global NOW
    NOW = now or datetime(2026, 12, 7, 10, 30, tzinfo=timezone.utc)
    sb, tc = FakeSB(rows, fresh), FakeTC(on, stove)
    monkeypatch.setattr(bt.SupabaseRest, "from_env", staticmethod(lambda: sb))
    monkeypatch.setattr(bt.TuyaClient, "from_env", staticmethod(lambda: tc))
    monkeypatch.setattr(bt, "password_from_env", lambda: "pw")
    monkeypatch.setattr(bt, "write_encrypted_json", lambda *a: None)
    monkeypatch.setattr(bt, "datetime", type("D", (datetime,), {"now": staticmethod(lambda tz=None: NOW)}))
    def sleep(x):
        Clock.t += x
    monkeypatch.setattr(bt.time, "sleep", sleep)
    monkeypatch.setattr(bt.time, "time", lambda: Clock.t)
    monkeypatch.setenv("BOILER_ACTION", action)
    monkeypatch.setenv("BOILER_TEST_CONFIRM", "IGEN")
    rc = bt.main()
    run.tc = tc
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
    # ma 15:00-kor érkezik: 11:30-kor (3,5 óra) még nem, 12:02-kor (kb. 3 óra) BE (a tulaj, 2026.12.13)
    assert run(monkeypatch, tmp_path, "auto", SAME_DAY, False)[1] == []
    noon = datetime(2026, 12, 7, 11, 2, tzinfo=timezone.utc)
    assert run(monkeypatch, tmp_path, "auto", SAME_DAY, False, now=noon) == (0, [True])


def test_auto_on_when_guest_already_inside(monkeypatch, tmp_path):
    inside = [{"source": "booking", "kind": "reservation", "start_date": "2026-12-06", "end_date": "2026-12-09"}]
    assert run(monkeypatch, tmp_path, "auto", inside, False) == (0, [True])


def test_auto_idle_when_empty(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "auto", LEFT, False)[1] == []


def test_auto_on_when_stale(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, "auto", LEFT, False, fresh=False)[1] == [True]


def test_terv_never_switches(monkeypatch, tmp_path):
    monkeypatch.delenv("BOILER_TEST_CONFIRM", raising=False)
    assert run(monkeypatch, tmp_path, "terv", SAME_DAY, False)[1] == []


def test_ki_turns_stove_off_one_by_one(monkeypatch, tmp_path):
    rc, cmds = run(monkeypatch, tmp_path, "ki", LEFT, True)
    log = run.tc.log
    assert rc == 0 and cmds == [False]
    assert [(d, c, v) for _, d, c, v in log] == [("d", "switch", False), ("p", "switch_2", False), ("p", "switch_1", False)]
    times = [t for t, *_ in log]
    assert all(b - a >= 3 for a, b in zip(times, times[1:]))
    assert not any(v for v in run.tc.stove.values())


def test_stove_untouched_when_guest_tonight(monkeypatch, tmp_path):
    run(monkeypatch, tmp_path, "auto", SAME_DAY, False)
    assert all(d == "d" for _, d, _, _ in run.tc.log)


def test_auto_empty_switches_stove_off_but_never_on(monkeypatch, tmp_path):
    run(monkeypatch, tmp_path, "auto", LEFT, False)
    assert [v for _, d, _, v in run.tc.log if d == "p"] == [False, False]
    for rows, fresh in ((SAME_DAY, True), (LEFT, False), (LEFT, True)):
        run(monkeypatch, tmp_path, "auto", rows, False, fresh=fresh)
        assert not any(v for _, d, _, v in run.tc.log if d == "p")


D8_1500 = datetime(2026, 12, 8, 14, 0, tzinfo=timezone.utc)
D8_2030 = datetime(2026, 12, 8, 19, 30, tzinfo=timezone.utc)
OFF = (False, False, False)


def test_preheat_two_stages_one_by_one(monkeypatch, tmp_path):
    rc, cmds = run(monkeypatch, tmp_path, "kalyha_be", LEFT, False, now=D8_1500, stove=OFF)
    log = run.tc.log
    assert rc == 0 and cmds == []                                    # a bojlerhez nem nyúl
    assert [(d, c, v) for _, d, c, v in log] == [("p", "switch_1", True), ("p", "switch_2", True)]
    assert log[1][0] - log[0][0] >= 3
    assert run.tc.stove["switch_3"] is False


def test_preheat_never_third_stage(monkeypatch, tmp_path):
    monkeypatch.setenv("STOVE_STAGES", "3")
    run(monkeypatch, tmp_path, "kalyha_be", LEFT, False, now=D8_1500, stove=OFF)
    assert "switch_3" not in [c for _, _, c, _ in run.tc.log]


def test_preheat_refused_when_arrival_far_or_stale(monkeypatch, tmp_path):
    run(monkeypatch, tmp_path, "kalyha_be", LEFT, False, stove=OFF)                       # 12.07: 51 óra
    assert run.tc.log == []
    run(monkeypatch, tmp_path, "kalyha_be", LEFT, False, now=D8_1500, stove=OFF, fresh=False)
    assert run.tc.log == []


def test_auto_keeps_preheat_on(monkeypatch, tmp_path):
    run(monkeypatch, tmp_path, "auto", LEFT, False, now=D8_2030, stove=(True, True, False))
    assert run.tc.log == []


def test_preheat_one_stage_only(monkeypatch, tmp_path):
    monkeypatch.setenv("STOVE_STAGES", "1")
    run(monkeypatch, tmp_path, "kalyha_be", LEFT, False, now=D8_2030, stove=OFF)
    assert [(d, c, v) for _, d, c, v in run.tc.log] == [("p", "switch_1", True)]
    assert run.tc.stove["switch_2"] is False and run.tc.stove["switch_3"] is False


def test_stove_off_with_guest_inside(monkeypatch, tmp_path):
    rc, cmds = run(monkeypatch, tmp_path, "kalyha_ki", SAME_DAY, True, stove=(True, True, False))
    log = run.tc.log
    assert rc == 0 and cmds == []                                    # a bojlerhez nem nyúl
    assert [(d, c, v) for _, d, c, v in log] == [("p", "switch_2", False), ("p", "switch_1", False)]
    assert log[1][0] - log[0][0] >= 3
    assert not any(v for v in run.tc.stove.values())


def test_stove_off_never_switches_on(monkeypatch, tmp_path):
    run(monkeypatch, tmp_path, "kalyha_ki", SAME_DAY, False, stove=OFF)
    assert run.tc.log == []
