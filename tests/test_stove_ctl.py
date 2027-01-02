"""A kályha-szabályzó döntései (f27/stove_ctl.py decide): előrejelzés, kímélés, kézi beavatkozás,
levezetés a kijelentkezés előtt, üres lakás. Csak a döntést nézi, kapcsolás nincs."""
from datetime import datetime, timedelta, timezone

from f27.stove_ctl import decide, lead_h, trend, stay_info, band, gas_signal, peak_at, BUDAPEST, CAP_TAG, HI_TAG, LO_TAG

T0 = datetime(2026, 12, 12, 10, 0, tzinfo=BUDAPEST).astimezone(timezone.utc)   # 11:00 helyi + 5 h -> nappali sáv


def ctx(**kw):
    c = {"now": T0, "t2": 22.0, "tr2": 0.0, "t3": 31.0, "stage": 1, "s3_on": False, "windows_open": False,
         "fresh": True, "guest_key": "booking:2026-12-11:2026-12-13",
         "checkout": datetime(2026, 12, 13, 10, tzinfo=BUDAPEST), "next_arrival": None,
         "t_out_min": 2.0, "last_action": None, "actions_24h": 0, "override": None}
    c.update(kw)
    return c


def test_too_hot_goes_off():
    assert decide(ctx(t2=22.9, tr2=0.1, t3=33))[0] == "off"
    assert decide(ctx(t2=23.4, tr2=-0.1, t3=25))[0] == "off"          # már most sáv + 0,8 fölött


def test_comfortable_stays():
    assert decide(ctx(t2=21.1, tr2=0.05))[0] == "none"


def test_cold_and_falling_turns_on():
    assert decide(ctx(stage=0, t2=21.4, tr2=-0.2, t3=29))[0] == "on1"
    assert decide(ctx(stage=0, t2=21.4, tr2=0.0, t3=26.5))[0] == "on1"   # kiürült kályhatest


def test_min_dwell_and_cap():
    last = {"kind": "on", "at": T0 - timedelta(hours=2)}
    assert decide(ctx(t2=22.3, tr2=0.0, t3=31, last_action=last))[0] == "none"
    assert decide(ctx(t2=22.8, tr2=0.0, t3=31, last_action=last))[0] == "off"   # 22,5-ös felső határ: a pihenő sem véd
    last = {"kind": "off", "at": T0 - timedelta(hours=1)}
    assert decide(ctx(stage=0, t2=21.0, tr2=-0.3, last_action=last))[0] == "none"
    assert decide(ctx(t2=22.8, tr2=0.0, t3=31, actions_24h=8))[0] == "off"     # a határ a 8-as korláton kívül
    assert decide(ctx(t2=22.6, tr2=0.0, t3=31, actions_24h=12))[0] == "none"    # de legfeljebb 12 / 24 óra
    assert decide(ctx(t2=23.5, actions_24h=12))[0] == "off"                     # 22,8 fölött akkor is


def test_no_on_with_open_window():
    assert decide(ctx(stage=0, t2=21.0, tr2=-0.3, windows_open=True))[0] == "none"


def test_guest_override_respected():
    ov = {"kind": "on", "at": T0 - timedelta(hours=2), "guest_key": "booking:2026-12-11:2026-12-13"}
    assert decide(ctx(t2=22.4, tr2=0.0, t3=32, override=ov))[0] == "none"            # 4 órán belül
    assert decide(ctx(t2=22.6, tr2=0.2, t3=34, override=ov))[0] == "off"             # a plafon a türelmet is felülírja
    ov["at"] = T0 - timedelta(hours=6)
    assert decide(ctx(t2=22.6, tr2=0.0, t3=31, override=ov))[0] == "off"             # 4 óra után a termosztát dönt
    assert decide(ctx(t2=21.2, tr2=0.0, t3=31, override=ov))[0] == "none"
    assert decide(ctx(t2=23.6, tr2=0.2, t3=34, override=ov))[0] == "off"             # túl meleg
    off = {"kind": "off", "at": T0 - timedelta(hours=6), "guest_key": "booking:2026-12-11:2026-12-13"}
    assert decide(ctx(stage=0, t2=20.5, tr2=-0.3, override=off))[0] == "none"        # 20 °C fölött nem
    assert decide(ctx(stage=0, t2=19.8, tr2=-0.3, override=off))[0] == "on1"
    other = dict(ov, guest_key="airbnb:x:y")
    assert decide(ctx(t2=23.2, tr2=0.2, t3=34, override=other))[0] == "off"         # másik vendég


def test_stage3_reduced_after_3h():
    ov = {"kind": "on", "at": T0 - timedelta(hours=3.5), "guest_key": "booking:2026-12-11:2026-12-13"}
    assert decide(ctx(stage=3, s3_on=True, t2=22.0, override=ov))[0] == "off3"
    ov["at"] = T0 - timedelta(hours=2)
    assert decide(ctx(stage=3, s3_on=True, t2=22.0, override=ov))[0] == "none"


def test_wind_down_before_checkout():
    co = datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    now = co - timedelta(hours=5)
    assert decide(ctx(now=now, checkout=co, t2=21.5, t_out_min=2.0))[0] == "off"
    assert decide(ctx(now=now, checkout=co, stage=0, t2=20.5, tr2=-0.3))[0] == "none"
    assert decide(ctx(now=now, checkout=co, stage=0, t2=19.2))[0] == "on1"
    early = co - timedelta(hours=10)
    assert decide(ctx(now=early, checkout=co, t2=20.7, tr2=0.0, t3=27.0))[0] == "none"   # éjjeli sávban rendben
    assert decide(ctx(now=early, checkout=co, t2=20.7, tr2=0.0, t3=31.0))[0] == "pause"  # éjszakai szünet


def test_lead_hours_follow_weather():
    assert lead_h(-6) == 5.0 and lead_h(2) == 6.5 and lead_h(8) == 8.0 and lead_h(20) == 9.0


def test_empty_flat():
    e = ctx(guest_key=None, checkout=None, next_arrival=T0 + timedelta(hours=60))
    assert decide(e)[0] == "off"
    assert decide(dict(e, stage=0, t2=15.8))[0] == "on1"                             # 16 °C alatt temperál
    assert decide(dict(e, stage=0, t2=16.5))[0] == "none"                            # 16-17 °C: már nem
    far = dict(e, next_arrival=T0 + timedelta(hours=20), stage=0, t2=20.0, tr2=-0.2)
    assert decide(far)[0] == "none"                                                  # még korai (12 óra, a tulaj)
    soon = dict(far, next_arrival=T0 + timedelta(hours=13))
    assert decide(soon)[0] == "on1"                                                  # előfűtés (12 óra + a kör fele)


def test_night_band():
    assert band(datetime(2026, 12, 12, 23, tzinfo=BUDAPEST)) == (20.0, 20.5)
    assert band(datetime(2026, 12, 12, 18, tzinfo=BUDAPEST)) == (21.0, 21.5)


def test_trend_and_stay():
    pts = [(T0 - timedelta(hours=2), 22.0), (T0 - timedelta(hours=1), 21.8), (T0, 21.6)]
    assert abs(trend(pts, T0) + 0.2) < 1e-9
    assert trend(pts[-1:], T0) is None
    rows = [{"source": "booking", "start_date": "2026-12-11", "end_date": "2026-12-13"},
            {"source": "airbnb", "start_date": "2026-12-13", "end_date": "2026-12-17"}]
    s = stay_info(rows, T0)
    assert s["guest_key"] == "booking:2026-12-11:2026-12-13"
    assert s["checkout"] == datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    assert s["next_arrival"] == datetime(2026, 12, 13, 15, tzinfo=BUDAPEST)


def test_short_wind_down_on_same_day_turnover():
    co = datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    na = datetime(2026, 12, 13, 15, tzinfo=BUDAPEST)
    assert decide(ctx(now=co - timedelta(hours=7), checkout=co, next_arrival=na, t2=21.3))[0] == "none"
    assert decide(ctx(now=co - timedelta(hours=4), checkout=co, next_arrival=na, t2=21.8))[0] == "off"
    after = co + timedelta(hours=4)        # a takarítás után, ablakok csukva: a termosztát újra dönthet
    assert decide(ctx(now=after, checkout=None, next_arrival=na, guest_key="airbnb:2026-12-13:2026-12-17",
                      stage=0, t2=20.4, tr2=-0.2, t3=24))[0] == "on1"


def test_series_fills_quiet_sensor():
    from f27.stove_ctl import series
    # csak a mostani érték és egy 5 órával korábbi: a trend mégis számolható
    pts = series([], 21.6, T0, 21.1)
    assert trend(pts, T0) is not None and trend(pts, T0) < 0
    # egy köztes jelentéssel
    pts = series([(T0 - timedelta(hours=1), 21.3)], 21.5, T0, 21.1)
    assert len(pts) == 3 and trend(pts, T0) < 0
    # nincs friss érték: nem talál ki pontot
    assert series([], None, T0, None) == []


def test_merge_stays_keeps_first_arrival():
    from f27.stove_ctl import merge_stays
    known = {}
    merge_stays([{"source": "booking", "start_date": "2026-12-11", "end_date": "2026-12-13"}], known)
    rows = merge_stays([{"source": "booking", "start_date": "2026-12-12", "end_date": "2026-12-13"}], known)
    assert rows[0]["start_date"] == "2026-12-11"
    now = datetime(2026, 12, 12, 6, 53, tzinfo=BUDAPEST)
    s = stay_info(rows, now)
    assert s["guest_key"] == "booking:2026-12-11:2026-12-13"
    assert s["checkout"] == datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)


def test_down_from_stage2_at_night():
    night = datetime(2026, 12, 12, 22, 52, tzinfo=BUDAPEST)
    last = {"kind": "on", "at": night - timedelta(hours=6)}
    # éjjeli sáv 20.5-21.5: 21.1 °C-nál vissza 1-esre
    a, _ = decide(ctx(now=night, stage=2, t2=21.1, tr2=0.0, last_action=last, checkout=None, guest_key="g"))
    assert a == "down"
    # még hűvös: marad 2-esen
    a, _ = decide(ctx(now=night, stage=2, t2=20.1, tr2=0.0, last_action=last, checkout=None, guest_key="g"))
    assert a == "none"
    # 1 óra után már visszaveheti 1-esre (óránkénti ellenőrzés)
    a, _ = decide(ctx(now=night, stage=2, t2=21.3, tr2=0.0, checkout=None, guest_key="g",
                      last_action={"kind": "on", "at": night - timedelta(hours=2)}))
    assert a == "down"
    # 1 órán belül nem
    a, _ = decide(ctx(now=night, stage=2, t2=21.3, tr2=0.0, checkout=None, guest_key="g",
                      last_action={"kind": "on", "at": night - timedelta(minutes=30)}))
    assert a == "none"


def test_checkout_day_booking_kept():
    from f27.stove_ctl import keep_started
    known = {"booking:2026-12-13": "2026-12-11", "airbnb:2026-12-17": "2026-12-13"}
    rows = [{"source": "booking", "start_date": "2026-12-18", "end_date": "2026-12-20"}]
    now = datetime(2026, 12, 13, 0, 23, tzinfo=BUDAPEST)
    out = keep_started(rows, known, "2026-12-13")
    s = stay_info(out, now)
    assert s["guest_key"] == "booking:2026-12-11:2026-12-13"
    assert s["checkout"] == datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    # a még meg nem kezdett (lemondott) foglalás nem jön vissza
    assert len(keep_started(rows, {"airbnb:2026-12-17": "2026-12-14"}, "2026-12-13")) == 1
    # az érkezés napján lemondott foglalás sem
    assert len(keep_started(rows, {"airbnb:2026-12-17": "2026-12-13"}, "2026-12-13")) == 1


def test_cancelled_before_arrival_not_resurrected():
    from f27.stove_ctl import keep_started
    known = {"airbnb:2026-12-26": "2026-12-24"}
    rows = [{"source": "airbnb", "start_date": "2026-12-26", "end_date": "2026-12-29"}]
    assert len(keep_started(rows, known, "2026-12-25", {"airbnb:2026-12-26": "2026-12-21"})) == 1
    assert len(keep_started(rows, known, "2026-12-25", {"airbnb:2026-12-26": "2026-12-24"})) == 2


def test_preheat_only_when_cold():
    """A tulaj (2026.12.13): kb. 12 órával az érkezés előtt 1-es fokozat, de csak ha hideg a lakás;
    a vendéget 20,5-21,5 °C-os nagy szobába fogadjuk."""
    e = ctx(guest_key=None, checkout=None, next_arrival=T0 + timedelta(hours=12), stage=0, last_action=None)
    assert decide(dict(e, t2=19.0, tr2=0.0))[0] == "on1"
    assert decide(dict(e, t2=21.0, tr2=0.0))[0] == "none"             # elég meleg, nem kell előfűtés
    assert decide(dict(e, t2=21.0, tr2=-0.1))[0] == "on1"             # 12 óra alatt 19,8-ra hűlne
    assert decide(dict(e, t2=19.0, windows_open=True))[0] == "none"
    warm = dict(e, stage=1, t2=22.1, tr2=0.1, last_action={"kind": "on", "at": T0 - timedelta(hours=6)})
    assert decide(warm)[0] == "off"                                  # túl a fogadási sávon
    ok = dict(warm, t2=21.0, tr2=0.0)
    assert decide(ok)[0] == "none"


def test_preheat_band_until_arrival_even_with_guest_key():
    """5 órán belül a foglalás már "bent lévő"-nek számít, de az érkezésig a fogadási sáv (20,5-21,5) dönt."""
    arr = T0 + timedelta(hours=3)
    e = ctx(guest_key="booking:2026-12-18:2026-12-20", checkout=T0 + timedelta(days=2), arrival=arr,
            next_arrival=None, stage=1, t2=21.9, tr2=0.2, last_action={"kind": "on", "at": T0 - timedelta(hours=8)})
    assert decide(e)[0] == "off"


def test_night_pause():
    ev = datetime(2026, 12, 18, 22, 52, tzinfo=BUDAPEST).astimezone(timezone.utc)
    last = {"kind": "on", "at": ev - timedelta(hours=16)}
    # feltöltött kályha, elég meleg szoba: szünet
    assert decide(ctx(now=ev, t2=20.8, tr2=0.1, t3=29.5, last_action=last))[0] == "pause"
    # hideg szoba vagy üres kályhatest: nincs szünet
    assert decide(ctx(now=ev, t2=20.2, tr2=0.1, t3=29.5, last_action=last))[0] == "none"
    assert decide(ctx(now=ev, t2=20.8, tr2=0.1, t3=27.0, last_action=last))[0] == "none"
    # fagyos éjszaka: magasabb küszöb; nagyon hideg: nincs szünet
    assert decide(ctx(now=ev, t2=20.8, tr2=0.1, t3=29.5, t_out_min=-2.0, last_action=last))[0] == "none"
    assert decide(ctx(now=ev, t2=21.1, tr2=0.1, t3=29.5, t_out_min=-2.0, last_action=last))[0] == "pause"
    assert decide(ctx(now=ev, t2=21.2, tr2=0.0, t3=29.5, t_out_min=-6.0, last_action=last))[0] == "none"
    # délután nincs szünet
    assert decide(ctx(t2=21.0, tr2=0.1, t3=29.5, last_action=last))[0] == "none"
    # hajnalban (02:52) a reggeli sávhoz mér, és visszakapcsol
    dawn = datetime(2026, 12, 19, 2, 52, tzinfo=BUDAPEST).astimezone(timezone.utc)
    off = {"kind": "off", "at": ev, "pause": True}
    assert decide(ctx(now=dawn, stage=0, t2=20.6, tr2=-0.1, t3=27.5, last_action=off))[0] == "on1"
    # félórás ütemnél: 21:30-kor még nincs szünet; a szünet 02:30-ig tart, ha nem túl hideg
    ev2 = datetime(2026, 12, 18, 21, 30, tzinfo=BUDAPEST).astimezone(timezone.utc)
    assert decide(ctx(now=ev2, t2=20.8, tr2=0.1, t3=29.5, last_action=last))[0] == "none"
    at1 = datetime(2026, 12, 19, 1, 30, tzinfo=BUDAPEST).astimezone(timezone.utc)
    p22 = {"kind": "off", "at": datetime(2026, 12, 18, 22, 0, tzinfo=BUDAPEST).astimezone(timezone.utc), "pause": True}
    assert decide(ctx(now=at1, stage=0, t2=20.4, tr2=-0.05, t3=28.0, last_action=p22))[0] == "none"
    assert decide(ctx(now=at1, stage=0, t2=20.4, tr2=-0.2, t3=28.0, last_action=p22))[0] == "on1"   # 20 °C-os alsó határ
    assert decide(ctx(now=at1, stage=0, t2=19.3, tr2=-0.2, t3=28.0, last_action=p22))[0] == "on1"


def test_charged_stove_stops_before_overheat():
    last = {"kind": "on", "at": T0 - timedelta(hours=8)}
    assert decide(ctx(t2=21.1, tr2=0.15, t3=32.0, last_action=last))[0] == "off"
    assert decide(ctx(t2=21.1, tr2=0.08, t3=32.0, last_action=last))[0] == "off"
    assert decide(ctx(t2=21.1, tr2=0.08, t3=29.0, last_action=last))[0] == "none"   # még nincs feltöltve
    assert decide(ctx(t2=21.1, tr2=-0.05, t3=32.0, last_action=last))[0] == "none"  # nem emelkedik


def _h(start, vals, step_min=60):
    return [(start + timedelta(minutes=i * step_min), v) for i, v in enumerate(vals)]


def test_gas_signal_real_pattern():
    # 12.13: a tulaj 15:10-kor 4-esre vette a gázt: a polc (12) 1 óra alatt +1,1, a kis szoba (1) nem mozdult
    now = datetime(2026, 12, 13, 16, 0, tzinfo=BUDAPEST).astimezone(timezone.utc)
    s0 = now - timedelta(hours=27)
    h12 = _h(s0, [18.6] * 25 + [18.7, 19.8, 19.9])
    h1 = _h(s0, [18.4] * 25 + [18.4, 18.2, 18.2])
    g = gas_signal(h12, h1, now)
    assert g["boost"] and g["why"] == "ugrás"
    # nyugodt nap (12.17): nincs jel
    now2 = datetime(2026, 12, 17, 18, 0, tzinfo=BUDAPEST).astimezone(timezone.utc)
    s1 = now2 - timedelta(hours=27)
    q12 = _h(s1, [20.8, 20.9, 20.8, 20.7] * 7)
    q1 = _h(s1, [18.4, 18.5] * 14)
    assert not gas_signal(q12, q1, now2)["boost"]
    # lassú, napos délután (12.14: +1,7 6 óra alatt, a kis szoba is +0,6): napsütésnél szigorúbb
    s2 = now2 - timedelta(hours=27)
    sun12 = _h(s2, [20.2] * 23 + [20.5, 20.8, 21.0, 21.2, 21.3])
    sun1 = _h(s2, [18.4] * 23 + [18.5, 18.6, 18.7, 18.8, 18.9])
    assert not gas_signal(sun12, sun1, now2, radiation=250)["boost"]


def test_gas_high_changes_decisions():
    last = {"kind": "on", "at": T0 - timedelta(hours=6)}
    # nappal, feltöltött kályha, a gáz is fűt: a kályha KI már a sáv alján + 0,3-nál
    assert decide(ctx(t2=21.35, tr2=0.05, t3=29.0, last_action=last, gas_high=True))[0] == "off"
    assert decide(ctx(t2=21.35, tr2=0.05, t3=29.0, last_action=last))[0] == "none"
    # KI állapotban: a gáz fűt, a kályha vár (hacsak nem túl hideg)
    off = {"kind": "off", "at": T0 - timedelta(hours=5)}
    assert decide(ctx(stage=0, t2=21.2, tr2=-0.1, t3=26.0, last_action=off, gas_high=True))[0] == "none"
    assert decide(ctx(stage=0, t2=21.2, tr2=-0.1, t3=26.0, last_action=off))[0] == "on1"
    assert decide(ctx(stage=0, t2=20.5, tr2=-0.2, t3=26.0, last_action=off, gas_high=True))[0] == "on1"


def test_presence_blocks_empty_flat():
    e = ctx(guest_key=None, checkout=None, next_arrival=T0 + timedelta(hours=60))
    assert decide(e)[0] == "off"
    assert decide(dict(e, presence_recent=True, t2=21.2))[0] == "none"


def test_keep_start():
    from f27.bookings import keep_start
    rows = [{"id": "b", "source": "booking", "start_date": "2026-12-19", "end_date": "2026-12-20"}]
    assert keep_start(rows, [{"start_date": "2026-12-18", "end_date": "2026-12-20"}], "2026-12-19")[0]["start_date"] == "2026-12-18"
    assert keep_start(rows, [{"start_date": "2026-12-20", "end_date": "2026-12-20"}], "2026-12-19")[0]["start_date"] == "2026-12-19"


GK = "booking:2026-12-11:2026-12-13"


def test_guest_cap_predictive_and_stepwise():
    ov = {"kind": "on", "at": T0 - timedelta(hours=0.5), "guest_key": GK}
    # a vendég 3 fokozatra tette, a szoba gyorsan melegszik: csak annyit veszünk le, amennyi kell (23 °C)
    a, r = decide(ctx(stage=3, s3_on=True, t2=21.3, tr2=0.4, t3=33, override=ov))
    assert a == "off3" and r.startswith(CAP_TAG)
    assert decide(ctx(stage=3, s3_on=True, t2=21.3, tr2=0.5, t3=33, override=ov))[0] == "down"
    assert decide(ctx(stage=3, s3_on=True, t2=21.4, tr2=0.6, t3=33, override=ov))[0] == "off"
    assert decide(ctx(stage=3, s3_on=True, t2=23.6, tr2=0.0, t3=33, override=ov))[0] == "off"   # már 23 fölött
    assert decide(ctx(stage=1, t2=22.6, tr2=0.0, t3=33, override=ov))[0] == "none"            # 23 alatt mehet
    c = ctx(stage=3, s3_on=True, t2=21.3, tr2=0.3, t3=33)
    assert peak_at(c, 3) > peak_at(c, 2) > peak_at(c, 1) > peak_at(c, 0)


def test_guest_cap_rearm():
    last = {"kind": "off", "at": T0 - timedelta(hours=1), "cap": True}
    ov = {"kind": "on", "at": T0 - timedelta(hours=0.5), "guest_key": GK}
    a, r = decide(ctx(t2=22.0, tr2=0.3, t3=33, last_action=last, override=ov))
    assert a == "none" and r.startswith(CAP_TAG)                                     # egy órát vár
    assert decide(ctx(t2=24.1, tr2=0.3, t3=33, last_action=last, override=ov))[0] == "off"  # 23,5 fölött nem vár
    ov["at"] = T0 - timedelta(hours=1.5)
    assert decide(ctx(t2=22.0, tr2=0.3, t3=33, last_action=last, override=ov))[0] == "off"


def test_guest_cap_weather_and_sun():
    ov = {"kind": "on", "at": T0 - timedelta(hours=3.5), "guest_key": GK}
    base = dict(t2=22.45, tr2=0.1, t3=30, override=ov)
    assert decide(ctx(**base))[0] == "none"
    a, r = decide(ctx(**base, sun12=1.0))                                            # napos délután jön
    assert a == "off" and r.startswith(CAP_TAG)
    assert decide(ctx(**base, t_out_now=5.0, t_out_mean12=10.0))[0] == "off"        # melegszik kint
    assert decide(ctx(**base, sun12=1.0, t_out_now=5.0, t_out_mean12=0.0))[0] == "none"  # hideg éjszaka jön


def test_own_upper_22_5():
    a, r = decide(ctx(t2=22.2, tr2=0.1, t3=31))                                      # a mi fűtésünk: 22,5-ig
    assert a == "off" and r.startswith(HI_TAG)
    assert decide(ctx(t2=21.1, tr2=0.05, t3=31))[0] == "none"
    young = {"kind": "on", "at": T0 - timedelta(minutes=30)}
    assert decide(ctx(t2=22.6, tr2=0.0, t3=31, last_action=young))[0] == "none"     # most kapcsoltuk: 1 óra
    assert decide(ctx(t2=22.9, tr2=0.0, t3=31, last_action=young))[0] == "off"      # 22,8 fölött akkor is
    a, r = decide(ctx(stage=2, t2=22.0, tr2=0.12, t3=31))                            # 2 fokozatról előbb 1-esre
    assert a == "down" and r.startswith(HI_TAG)


def test_lower_bound_20_with_guest():
    off = {"kind": "off", "at": T0 - timedelta(hours=1.2)}
    a, r = decide(ctx(stage=0, t2=20.6, tr2=-0.3, t3=28, last_action=off))         # 3 óra múlva 19,7 lenne
    assert a == "on1" and r.startswith(LO_TAG)
    assert decide(ctx(stage=0, t2=20.6, tr2=-0.1, t3=28, last_action=off))[0] == "none"
    assert decide(ctx(stage=0, t2=20.6, tr2=-0.3, t3=28, last_action=off, windows_open=True))[0] == "none"
    assert decide(ctx(stage=0, t2=19.8, t3=28, last_action={"kind": "off", "at": T0 - timedelta(minutes=30)}))[0] == "none"  # 1 óra
    gov = {"kind": "off", "at": T0 - timedelta(hours=1), "guest_key": GK}
    assert decide(ctx(stage=0, t2=20.3, tr2=-0.3, t3=28, override=gov))[0] == "none"    # a vendég KI-kapcsolta
    assert decide(ctx(stage=0, t2=19.9, tr2=-0.3, t3=28, override=gov))[0] == "on1"     # de 20 alatt BE
    # üres lakásban nincs alsó határ (ott a fagyvédelem)
    assert decide(ctx(stage=0, t2=19.5, tr2=-0.3, t3=28, guest_key=None, next_arrival=None,
                      checkout=None, last_action=off))[0] == "none"
    # a levezetés alatt (a vendég indul) csak a tényleges hőfok
    co = datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    now = co - timedelta(hours=5)
    assert decide(ctx(now=now, checkout=co, stage=0, t2=20.4, tr2=-0.3, last_action=off))[0] == "none"
    assert decide(ctx(now=now, checkout=co, stage=0, t2=19.9, tr2=-0.3, last_action=off))[0] == "on1"
    assert decide(ctx(now=now, checkout=co, stage=1, t2=20.1, tr2=-0.1))[0] == "none"   # nem kapcsoljuk le


def test_presence_ignored_after_checkout():
    from f27.stove_ctl import presence_recent_of
    now = datetime(2026, 12, 20, 11, 7, tzinfo=BUDAPEST)
    pt = datetime(2026, 12, 20, 9, 55, tzinfo=BUDAPEST)
    rows = [{"end_date": "2026-12-20"}, {"end_date": "2026-12-29"}]
    assert not presence_recent_of(pt, rows, now, True)                        # ma 10:00-kor kijelentkeztek
    assert presence_recent_of(pt, [{"end_date": "2026-12-18"}], now, True)    # régebbi kijelentkezés: számít
    assert presence_recent_of(pt, [], now, True)
    assert not presence_recent_of(now - timedelta(hours=9), [], now, True)    # 8 óránál régebbi jel
    assert not presence_recent_of(pt, [], now)                                # 2026.12.20 óta kikapcsolva


# ---- előrejelzés (2026.12.26): nem várjuk meg az esést; a Deno-tesztekkel azonos esetek ----
def _fc(xs):
    return {"off": xs, "one": [x + 0.1 * i for i, x in enumerate(xs)], "now": xs}


def test_floor_forecast():
    night = datetime(2026, 12, 11, 23, 37, tzinfo=BUDAPEST).astimezone(timezone.utc)
    pause = {"kind": "off", "at": night - timedelta(hours=1.5), "pause": True}
    cool = _fc([20.6, 20.5, 20.4, 20.2, 20.05, 19.9, 19.8])
    base = dict(now=night, stage=0, t2=20.7, tr2=0.0, t3=29, last_action=pause)
    act, why = decide(ctx(**base, fc=cool))
    assert act == "on1" and "előre" in why
    assert decide(ctx(**base, fc=_fc([20.7, 20.6, 20.6, 20.5, 20.5, 20.4, 19.9])))[0] == "none"
    assert decide(ctx(**base, fc=cool, windows_open=True))[0] == "none"
    assert decide(ctx(**base, fc=cool, actions_24h=12))[0] == "none"
    ev = datetime(2026, 12, 11, 22, 7, tzinfo=BUDAPEST).astimezone(timezone.utc)
    on = dict(now=ev, t2=20.8, tr2=0.1, t3=30.0, last_action={"kind": "on", "at": ev - timedelta(hours=6)})
    assert decide(ctx(**on, fc=_fc([20.8, 20.8, 20.7, 20.6, 20.5, 20.4])))[0] == "off"
    assert decide(ctx(**on, fc=_fc([20.8, 20.7, 20.5, 20.4, 20.3, 20.2])))[0] == "none"


def test_forecast_model():
    from f27.stove_ctl import forecast
    now = 1798300000.0

    def hist(n=48):
        return [{"t": now - (n * 2 - i) * 1800, "w": 0, "t1": 19.5, "t2": 20.5, "to": 3, "win": False} for i in range(n * 2 + 1)]
    f = forecast(hist(), [(now + i * 3600, 3, 0) for i in range(20)], now, 0)
    assert f["one"][5] > f["off"][5] + 0.4 and f["one"][0] == f["off"][0]
    assert forecast(hist(), [(now + i * 3600, -7, 0) for i in range(20)], now, 0)["off"][5] < f["off"][5] - 0.2
    assert forecast(hist(6), [(now, 3, 0)], now, 0) is None


def test_cap_from_forecast():
    base = dict(t2=21.1, tr2=0.45, t3=35.9)
    off = [21.3, 21.4, 21.3, 21.3, 21.2, 21.1]
    last = {"kind": "on", "at": T0 - timedelta(hours=2)}
    assert decide(ctx(**base))[0] == "off"
    assert decide(ctx(**base, last_action=last, fc={"off": off, "one": [21.3, 21.5, 21.6, 21.7, 21.8, 21.8]}))[0] == "none"
    act, why = decide(ctx(**base, fc={"off": off, "one": [21.4, 21.7, 22.0, 22.2, 22.3, 22.35]}))
    assert act == "off" and why.startswith(HI_TAG)


def test_window_and_forecast_thermostat():
    """Nyitott ablak és előrejelzéses termosztát (2026.12.26); a részletes esetek: tests/edge/stove_test.ts."""
    from f27.stove_ctl import WIN_TAG, win_state
    ov = {"kind": "on", "at": T0 - timedelta(minutes=30), "guest_key": GK}
    act, why = decide(ctx(stage=3, s3_on=True, t2=21.0, override=ov, windows_open=True, win_open_h=0.26))
    assert act == "off" and why.startswith(WIN_TAG)
    assert decide(ctx(stage=3, s3_on=True, t2=21.0, override=ov, windows_open=True, win_open_h=0.2))[0] == "none"
    assert decide(ctx(stage=3, s3_on=True, t2=21.0, override=ov, windows_open=True, win_open_h=1, win_offs=2))[0] == "none"
    assert decide(ctx(stage=0, t2=21.3, fc=_fc([21.3, 21.2, 21.1, 21.0, 20.8, 20.7])))[0] == "on1"
    assert decide(ctx(stage=0, t2=21.3, pref=-0.5, fc=_fc([21.3, 21.2, 21.1, 21.0, 20.8, 20.7])))[0] == "none"
    h = lambda x: T0 + timedelta(hours=x)  # noqa: E731
    assert win_state([("9", h(-2), True), ("10", h(-1), True), ("10", h(-.5), False), ("7", h(-3), True)], T0) == (h(-2), h(-.5))


def test_owner_requests_do_not_use_the_daily_eight():
    from f27.stove_ctl import auto_count
    modes = ["dontes", "dontes", "be2", "le2", "dontes"]
    assert auto_count(modes) == 3
    base = dict(t2=20.6, tr2=0.0, t3=29, stage=0, fc=None)
    capped = decide(ctx(**base, actions_24h=11))
    free = decide(ctx(**base, actions_24h=11, auto_24h=3))
    assert "kímélem" in capped[1] and "kímélem" not in free[1]


def test_masfel_fok_es_friss_jel():
    """2026.12.28: +1,5-ös sáv, saját határ a sáv szerint, 4 óráig véd a „fázom” jel (a Deno-változattal azonos)."""
    from f27.stove_ctl import own_max, warm_at
    n = datetime(2026, 12, 28, 19, 37, tzinfo=BUDAPEST)
    assert band(n, 1.5) == (22.5, 23.0) and [round(own_max(x), 1) for x in (0, 1, 1.5)] == [22.5, 22.8, 23.0]
    one = [21.99, 22.18, 22.28, 22.35, 22.39, 22.41]
    f = {"off": one, "one": one, "two": one, "three": one}
    b = dict(now=n, checkout=datetime(2026, 12, 29, 10, tzinfo=BUDAPEST), t2=21.7, t3=35.2, pref=1.0, fc=f,
             warm_at=n - timedelta(minutes=30))
    assert decide(ctx(**b))[0] == "none"
    off = dict(b, stage=0, t2=21.3, pref=0.5, last_action={"kind": "off", "at": n - timedelta(hours=1.5)})
    assert decide(ctx(**off))[0] == "on1" and decide(ctx(**dict(off, warm_at=None)))[0] == "none"
    assert warm_at([{"kind": "on", "at": 1, "stage": 2}, {"kind": "off", "at": 2, "stage": 1}, {"kind": "air", "at": 3}]) == 1
    assert warm_at([{"kind": "on", "at": 1, "stage": 2}, {"kind": "off", "at": 2, "stage": 0}]) is None


def test_nappal_vegig_be_a_melegebbet_keronel():
    n = datetime(2026, 12, 11, 13, tzinfo=BUDAPEST)
    f = {k: [22.4] * 6 for k in ("off", "one", "two", "three")}
    b = dict(now=n, checkout=datetime(2026, 12, 13, 10, tzinfo=BUDAPEST), t2=22.4, t3=33.0, stage=1, fc=f,
             last_action={"kind": "on", "at": n - timedelta(hours=9)})
    assert [decide(ctx(**dict(b, pref=p)))[0] for p in (0.5, 1.0)] == ["off", "none"]
    off = dict(b, stage=0, pref=1.0, last_action={"kind": "off", "at": n - timedelta(hours=1.2)})
    assert decide(ctx(**off))[0] == "on1" and decide(ctx(**dict(off, now=n.replace(hour=23), last_action=None)))[0] == "none"


def test_cap_counts_with_owner_timer():
    """2026.12.29: a 3-ast a tulaj időzítője úgyis lekapcsolja, a várható csúcs ezzel számol (a Deno-teszttel azonos)."""
    from f27.stove_ctl import next_timer
    b = lambda h, m, d=12: datetime(2026, 12, d, h, m, tzinfo=BUDAPEST).astimezone(timezone.utc)
    assert next_timer(b(18, 37)) == b(20, 0) and next_timer(b(22, 0)) == b(23, 59) and next_timer(b(23, 59)) == b(4, 0, 13)
    fc = {"off": [21.59, 21.66, 21.67, 21.63, 21.56, 21.47], "one": [21.59, 21.73, 21.85, 21.95, 22.01, 22.06],
          "two": [21.59, 21.8, 22.03, 22.26, 22.46, 22.65], "three": [21.59, 21.88, 22.22, 22.57, 22.92, 23.24]}
    def at(h, m):
        n = b(h, m)
        return ctx(now=n, stage=3, s3_on=True, t2=21.4, t3=26.7, fc=fc,
                   override={"kind": "on", "at": n - timedelta(hours=1), "guest_key": GK})
    assert 22.65 < peak_at(at(18, 37), 3) < 22.95
    assert decide(at(18, 37))[0] == "none"
    assert decide(at(0, 10))[0] == "off3"


def test_warm_night_only_for_one_guest():
    b = lambda d, h, p: band(datetime(2027, 1, d, h, tzinfo=BUDAPEST), p)
    assert b(2, 23, 1.5) == b(5, 3, 1.5) == (22.0, 22.5) and b(3, 2, 0.5) == (20.5, 21.0)
    assert b(3, 12, 1.5) == (23.0, 23.5) and b(5, 12, 1.5) == (22.5, 23.0) and b(5, 23, 1.5) == (21.5, 22.0)
    from f27.stove_ctl import cap_c, own_max
    at, late = datetime(2027, 1, 3, 12, tzinfo=BUDAPEST), datetime(2027, 1, 5, 12, tzinfo=BUDAPEST)
    assert [cap_c(at, 1.5), cap_c(at, .5), cap_c(late, 1.5), own_max(1.5, at), own_max(1.5, late)] == [23.5, 23, 23, 23.5, 23]


def test_checkout_evening_and_after():
    """Levezetés az utolsó estén és a 10:00 utáni KI (a tulaj, 2027.01.02.), a Deno-teszt párja."""
    co = datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    eve = co - timedelta(hours=11)

    def fc(x):
        o = [x - 0.1 * i for i in range(12)]
        return {"off": o, "one": [v + 0.1 * i for i, v in enumerate(o)], "two": o, "three": o, "now": o}
    k = lambda **kw: decide(ctx(**{"now": eve, "checkout": co, "t2": 22.0, "check_gap_h": 0.5, **kw}))  # noqa: E731
    assert k(fc=fc(22))[0] == "off" and k(fc=fc(22))[1].startswith("levezetés")
    assert not k(fc=fc(22), pref=1.0)[1].startswith("levezetés")
    assert k(fc=fc(22.3), pref=1.0)[0] == "off"
    assert k(stage=0, fc=fc(21.3), last_action={"kind": "off", "at": eve - timedelta(hours=2)})[0] == "on1"
    rows = [{"source": "booking", "start_date": "2026-12-11", "end_date": "2026-12-13"}]
    assert stay_info(rows, co)["left"] == co and "left" not in stay_info(rows, co - timedelta(seconds=1))
    g = lambda **kw: decide(ctx(**{"now": co, "checkout": None, "guest_key": None, "left": co, "stage": 1, **kw}))[0]  # noqa: E731
    assert [g(), g(t2=None), g(fresh=False), g(actions_24h=12)] == ["off"] * 4
    ov = {"kind": "on", "at": co + timedelta(hours=1), "guest_key": None}
    assert g(now=co + timedelta(hours=1.5), override=ov) == "none"
    assert g(now=co + timedelta(hours=2), override=ov) == "off"


def test_no_on_in_last_three_hours():
    co = datetime(2026, 12, 13, 10, tzinfo=BUDAPEST)
    off = {"kind": "off", "at": co - timedelta(hours=11)}
    got = [decide(ctx(now=co - timedelta(hours=h), checkout=co, stage=0, t2=t, tr2=-0.3, last_action=off, check_gap_h=0.5))[0]
           for h, t in ((3.5, 19.4), (2.9, 19.4), (2, 18.5), (0.5, 19.0))]
    assert got == ["on1", "none", "none", "none"]
