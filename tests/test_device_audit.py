from f27.device_audit import audit, secs, verdict

NOW = 1_800_000_000
DAY = 86400


def test_verdict_never_suggests_used_or_online():
    old = NOW - 400 * DAY
    assert verdict(True, False, old, NOW) == "hasznalt"
    assert verdict(False, True, old, NOW) == "el"
    assert verdict(False, None, old, NOW) == "el"            # ismeretlen állapot: nem javasoljuk
    assert verdict(False, False, old, NOW) == "torolheto"
    assert verdict(False, False, NOW - 10 * DAY, NOW) == "megnezni"
    assert verdict(False, False, None, NOW) == "megnezni"


def test_audit_marks_mapped_devices():
    cfg = {"F27": {"devices": [{"pink": "1", "role": "thermo", "label": "x", "match": ["hőmérő - kis szoba"]}]}}
    devs = [{"id": "a", "name": "F27 - Hőmérő - Kis szoba", "online": False, "update_time": NOW - 200 * DAY, "owner_id": 5},
            {"id": "b", "name": "régi", "online": False, "update_time": NOW - 200 * DAY, "owner_id": 5}]
    r = {x["name"]: x for x in audit(devs, cfg, {}, NOW)}
    assert r["F27 - Hőmérő - Kis szoba"]["verdict"] == "hasznalt"
    assert r["régi"]["verdict"] == "torolheto" and r["régi"]["home"] == "F27" and r["régi"]["days"] == 200


def test_secs():
    assert secs(1_800_000_000_000) == NOW and secs(0) is None and secs(None) is None
