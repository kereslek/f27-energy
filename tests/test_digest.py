"""Offline tesztek a napi e-mail összefoglalóhoz (f27.digest): naponta legfeljebb egy levél,
20:00 előtt nem, kimaradt kör után pótol, éjfél után már nem, a tartalom részei, kikapcsolás,
hiányzó beállítás vagy tábla, SMTP-hiba, és hogy a publikus megjegyzésbe ne kerüljön érték.

Futtatás a repó gyökeréből:  python -m unittest discover -s tests -v
"""

from __future__ import annotations

import re
import smtplib
import unittest
from datetime import datetime, timedelta, timezone

from f27 import alerts as A
from f27 import digest as DG
from f27 import report_stats as RS
from f27 import weather as WE
from f27.supa import SupabaseRest
from tests.test_alerts import ENV, SECRETS, devices
from tests.test_pipeline import supa_server

# 2026.11.08 vasárnap, téli idő: Budapest = UTC+1
AT = lambda h, m=0, d=8: datetime(2026, 11, d, h - 1, m, tzinfo=timezone.utc) if h >= 1 else datetime(2026, 11, d - 1, 23, m, tzinfo=timezone.utc)


def fake_archive(start, end):
    """Open-Meteo archív helyett: tavaly minden nap 5,0 °C (a tesztek nem mennek ki a hálózatra)."""
    d, out = datetime.fromisoformat(start).date(), {}
    while d <= datetime.fromisoformat(end).date():
        out[d.isoformat()] = 5.0
        d += timedelta(days=1)
    return out


def _norm(body):
    """A számozott teendők ("1. X") a "- X" formára, hogy a sorok egyszerűen összevethetők legyenek."""
    return [re.sub(r"^\d+\. ", "- ", l) for l in body.splitlines()]


class TestDigest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._arch = WE.archive_daily
        WE.archive_daily = fake_archive

    @classmethod
    def tearDownClass(cls):
        WE.archive_daily = cls._arch

    def setUp(self):
        self.sb = supa_server()
        for p in ("1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "P", "X5", "X7", "X8", "X9", "G"):
            self.sb.db["devices"][p] = {"pink": p, "meta": None}
        self.mails = []
        self.boom = None

    def tearDown(self):
        self.sb.close()

    def sender(self, msg, environ):
        if self.boom:
            raise self.boom
        self.mails.append(msg)

    def run_at(self, now, environ=None, **o):
        self.sb.db["device_status"] = devices(now, **o)
        n = len(self.mails)
        r = DG.run_digest(SupabaseRest(self.sb.url, self.sb.secret), now=now,
                          environ=ENV if environ is None else environ, sender=self.sender)
        r["new"] = self.mails[n:]
        return r

    def test_once_a_day_at_20(self):
        self.assertEqual(self.run_at(AT(19, 50))["new"], [])
        self.assertEqual(self.run_at(AT(19, 50))["note"], "Napi összefoglaló: nem kellett.")
        r = self.run_at(AT(20, 0))
        self.assertEqual(len(r["new"]), 1)
        self.assertEqual(r["note"], "Napi összefoglaló: elküldve.")
        self.assertEqual(r["new"][0]["subject"], "▓▒░ F27·NRG ░▒▓ 11.08 V » napi jelentés")
        log = self.sb.db["alert_log"][-1]
        self.assertEqual((log["kind"], log["rule_key"], log["channels"]), ("digest", "digest:2026-11-08", "email"))
        for m in (10, 20, 50):
            self.assertEqual(self.run_at(AT(20, m))["new"], [], "naponta legfeljebb egy")
        self.assertEqual(self.run_at(AT(23, 55))["new"], [])

    def test_missed_round_catches_up_but_not_after_midnight(self):
        r = self.run_at(AT(21, 40))                                   # a 20:00-s kör elmaradt
        self.assertEqual(len(r["new"]), 1)
        self.sb.db["alert_log"].clear()
        r = self.run_at(AT(0, 5, d=9))                                # éjfél után: már a 9-e, még nincs 20:00
        self.assertEqual(r["new"], [])
        self.assertEqual(self.run_at(AT(20, 0, d=9))["new"][0]["subject"], "▓▒░ F27·NRG ░▒▓ 11.09 H » napi jelentés")

    def test_time_setting_and_off(self):
        self.sb.db["alert_settings"][1] = {"id": 1, "config": {"digest": {"on": True, "time": "18:00"}}}
        self.assertEqual(self.run_at(AT(17, 50))["new"], [])
        self.assertEqual(len(self.run_at(AT(18, 0))["new"]), 1)
        self.sb.db["alert_log"].clear()
        self.sb.db["alert_settings"][1]["config"] = {"digest": {"on": False, "time": "20:00"}}
        r = self.run_at(AT(20, 30))
        self.assertEqual((r["new"], r["note"]), ([], "Napi összefoglaló: kikapcsolva."))

    def test_without_smtp_or_table(self):
        r = self.run_at(AT(20, 0), environ={"NTFY_TOPIC": "x"})
        self.assertEqual(r["new"], [])
        self.assertIn("nincs beállított e-mail", r["note"])
        sb2 = supa_server(no_tables=("alert_settings",))
        try:
            r = DG.run_digest(SupabaseRest(sb2.url, sb2.secret), now=AT(20, 0), environ=ENV, sender=self.sender)
        finally:
            sb2.close()
        self.assertIn("supabase/migrations/006_alerts.sql", r["note"])
        self.assertEqual(self.mails, [])

    def test_smtp_error_is_retried_and_hidden(self):
        self.boom = smtplib.SMTPAuthenticationError(535, b"tulaj@pelda.hu jelszo-1234 rossz")
        r = self.run_at(AT(20, 0))
        self.assertTrue(r["error"])
        self.assertEqual(r["note"], "Napi összefoglaló: hiba (SMTPAuthenticationError).")
        self.assertEqual(self.sb.db["alert_log"], [])
        self.boom = None
        self.assertEqual(len(self.run_at(AT(20, 10))["new"]), 1)     # a következő kör pótolja

    def test_log_failure_never_causes_resend(self):
        # a jelölő a küldés ELŐTT íródik: ha a napló hibázik, nem megy levél (nincs kettős küldés)
        from f27.supa import SupabaseError

        class BadLog(SupabaseRest):
            def insert(self, table, rows):
                raise SupabaseError(500, "XX000")

        self.sb.db["device_status"] = devices(AT(20, 0))
        r = DG.run_digest(BadLog(self.sb.url, self.sb.secret), now=AT(20, 0), environ=ENV, sender=self.sender)
        self.assertEqual(self.mails, [])
        self.assertTrue(r["error"])
        # sikeres küldés után a jelölő ott marad, a következő kör nem küld
        self.assertEqual(len(self.run_at(AT(20, 0))["new"]), 1)
        self.assertEqual([x["rule_key"] for x in self.sb.db["alert_log"]], ["digest:2026-11-08"])
        self.assertEqual(self.run_at(AT(20, 10))["new"], [])

    def test_content_sections(self):
        db = self.sb.db
        db["alert_log"] += [
            {"id": 1, "ts": AT(14, 2).isoformat(), "rule_key": "temp_hi:3", "kind": "fired", "text": "F27 riasztás: Kályha mögött 39,2 °C (határ 38 °C).", "channels": "push"},
            {"id": 2, "ts": AT(14, 32).isoformat(), "rule_key": "temp_hi:3", "kind": "resolved", "text": "F27: megszűnt: Kályha mögött 36,0 °C (határ 38 °C).", "channels": "push"},
            {"id": 3, "ts": AT(1, 10).isoformat(), "rule_key": "temp_hi:2", "kind": "fired", "text": "F27 riasztás: Nagy szoba 23,0 °C (határ 22 °C).", "channels": "visszatartva: csendes órák"},
            {"id": 4, "ts": AT(9, 0, d=7).isoformat(), "rule_key": "temp_lo:1", "kind": "fired", "text": "tegnapi", "channels": "push"},
        ]
        db["alert_state"]["open_heat:8"] = {"rule_key": "open_heat:8", "active": True, "last_text": "F27: ablak nyitva fűtés közben: Kis szoba ablak 20 perce, közben a kályha 1 kW-on."}
        db["energy_daily"][("2026-11-08", "X5")] = {"day": "2026-11-08", "pink": "X5", "kwh": 12.3}
        db["energy_daily"][("2026-11-08", "X9")] = {"day": "2026-11-08", "pink": "X9", "kwh": 2.0}
        db["energy_daily"][("2026-11-07", "X7")] = {"day": "2026-11-07", "pink": "X7", "kwh": 5.0}
        db["weather_daily"] = [{"day": "2026-11-08", "t_avg": 6.1}]
        db["bookings"]["a"] = {"id": "a", "source": "airbnb", "kind": "reservation", "start_date": "2026-11-09", "end_date": "2026-11-12", "seen_at": "x"}
        r = self.run_at(AT(20, 0), **{"8": {"doorcontact_state": True}, "7": {"battery_percentage": 15},
                                      "4": {"online": False}, "1": {"age_min": 14 * 60},
                                      "P": {"switch_1": True}, "X5": {"cur_power": 9950}, "X7": {"switch": False}})
        body = r["new"][0]["email_body"]
        order = [body.index(h) for h in ("TL;DR", "Riasztások ma\n~~~", "Teendők\n~~~", "Holnap (nov. 9. hétfő)", "ÉRZÉKELŐK MOST", "Térkép: " + A.MAP_URL)]
        self.assertEqual(order, sorted(order))
        # riasztások listában, kezdet-vég és időtartam szerint (a tulaj választása, 3B)
        lines = body.splitlines()
        i = lines.index("Riasztások ma")
        self.assertEqual(lines[i + 2:i + 7], ["1. 01:10-most (18ó50p) Nagy szoba 23,0 °C (határ 22 °C)",
                                              "   push: nem (csendes órák) · még aktív",
                                              "2. 14:02-14:32 (30p) Kályha mögött 39,2 °C (határ 38 °C)",
                                              "   push: igen", "Összesen: 2 · aktív most: 1"])
        self.assertNotIn("tegnapi", body)
        # TL;DR: nyitott ablak fűtés közben a legnagyobb tétel
        self.assertIn(" Pazarlás ...: ablak nyitva fűtés közben", lines)
        self.assertIn(" Teendő .....: csukd be: Kis szoba ablak", lines)
        for line in (                     "- Aktív riasztás: F27: ablak nyitva fűtés közben: Kis szoba ablak 20 perce, közben a kályha 1 kW-on.",
                     "- Nyitva: Kis szoba ablak", "- Elem merül (15 %): Konyha ablak", "- Nem elérhető: Hőmérő, fürdő",
                     "- Régóta hallgat (14 órája): Hőmérő, kis szoba",
                     "- Holnap érkezik vendég, de a bojler (7-es kör) le van kapcsolva: legkésőbb holnap 12:00-kor kapcsold vissza.",
                     "- Érkezés 15:00 (Airbnb-vendég), felfűtés 12:00-tól",
                     "- Kályhakapcsoló: 1/3 fokozat"):
            self.assertIn(line, _norm(body))
        self.assertNotIn("Mai fogyasztás", body)                       # duplikáció volt, a Statisztika mutatja
        self.assertTrue(r["new"][0]["subject"].startswith("⚠ RIASZTÁS · ▓▒░ F27·NRG"), r["new"][0]["subject"])
        self.assertNotIn("tegnapi", body)
        self.assertNotIn("lekapcsolható (csak javaslat).\n- A kályha", body)
        self.assertNotIn("pedig ma éjjel nincs vendég", body)        # holnap érkezik vendég
        # zárt, régóta hallgató nyílászáró: nem hír (a tulaj kérése); nyitva + régóta hallgat: igen
        db["alert_log"] = [x for x in db["alert_log"] if x["kind"] != "digest"]
        r = self.run_at(AT(20, 5, d=1), **{"5": {"age_min": 57 * 60}, "6": {"age_min": 57 * 60}, "9": {"age_min": 57 * 60},
                                            "10": {"doorcontact_state": True, "age_min": 30 * 60}})
        body = r["new"][0]["email_body"]
        self.assertNotIn("Régóta hallgat", body)
        self.assertIn("- Nyitva jelez, de 30 órája nem jelentett (lehet régi jelzés): Nagy szoba jobb ablak", _norm(body))
        # Airbnb-foglalás nélküli napok: VÉDŐSZABÁLY (2026.11.15), a Bookingról szinkronizált foglalások az
        # exportban nem látszanak, ezért nincs "üres lakás", és nincs kályha- vagy bojler-lekapcsolási javaslat
        db["bookings"].clear()
        db["alert_log"] = [x for x in db["alert_log"] if x["kind"] != "digest"]
        r = self.run_at(AT(20, 15, d=8), **{"P": {"switch_1": True}, "X5": {"cur_power": 9950}})
        body = r["new"][0]["email_body"]
        self.assertIn("- Kályha most: fűt", _norm(body))
        for bad in ("lekapcsolható", "nincs vendég", "a lakás üres", "üres lakás"):
            self.assertNotIn(bad, body)
        self.assertIn("- Az Airbnb-naptárban holnap nincs érkezés vagy távozás. Booking-vendég lehet", body)

    def test_quiet_day_and_public_note(self):
        r = self.run_at(AT(20, 0), **{"X7": {"switch": False}})
        body = r["new"][0]["email_body"]
        self.assertIn("- Nem volt riasztás.", _norm(body))
        self.assertIn("- Nincs teendő.", _norm(body))
        self.assertIn("- Ma éjjel: az Airbnb-naptárban szabad (Booking-vendég lehet, az exportban nem látszik).", _norm(body))
        for s in SECRETS + ["21,4", "Kis szoba", "°C", "kWh"]:
            self.assertNotIn(s, r["note"])

    def test_email_is_built_for_smtp(self):
        """A teljes út: a levél az SMTP-küldőn át (hamis smtplib), a próba és a riasztás nem e-mail."""
        sent = []

        class S:
            def __init__(self, *a, **k):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def ehlo(self):
                pass

            def starttls(self, context=None):
                pass

            def login(self, u, p):
                pass

            def send_message(self, m):
                sent.append(m)
        mod = type("M", (), {"SMTP": S, "SMTP_SSL": S})
        self.sender = lambda msg, environ: A.send_email(msg, environ, smtp=mod)
        self.run_at(AT(20, 0))
        self.assertEqual(sent[0]["Subject"], "▓▒░ F27·NRG ░▒▓ 11.08 V » napi jelentés")
        self.assertIn("Teendők\n~~~~~~~", sent[0].get_body(("plain",)).get_content())
        html_part = sent[0].get_body(("html",)).get_content()
        self.assertIn("monospace", html_part)                     # fix szélesség: a táblázat nem csúszik szét
        self.assertIn("proudly presents", html_part)


class TestDigestStats(unittest.TestCase):
    """Az esti levél statisztikája: ASCII-táblázat, ugyanaddig az óráig számolt összevetés,
    órás oszlopsor, hőmérők, ajtónyitások, előző hónap az app előzményéből, ASCII-kép, HTML."""

    def setUp(self):
        self.sb = supa_server(history=True)
        for p in ("1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "P", "X5", "X7", "X8", "X9", "G"):
            self.sb.db["devices"][p] = {"pink": p, "meta": None}
        self.mails, self.boom = [], None
        mh = self.sb.db["metrics_hourly"]
        # 8 nap kályha: óránként 1,05 kWh, ma 20:00-ig (Budapest), tegnap ugyanígy, de ma 0-5 óra között 0
        for k in range(0, 9):
            day0 = datetime(2026, 11, 8, 0, 0, tzinfo=timezone.utc) - timedelta(days=k, hours=1)   # budapesti éjfél
            for hh in range(24):
                t = day0 + timedelta(hours=hh)
                if t >= AT(20, 0):
                    break
                kwh = 0.0 if (k == 0 and hh < 6) else 1.05
                mh[("X5", t.isoformat())] = {"pink": "X5", "hour": t.isoformat(), "kwh": kwh, "w_max": 1000.0}
                mh[("X7", t.isoformat())] = {"pink": "X7", "hour": t.isoformat(), "kwh": 0.1, "w_max": 1800.0}
                if k <= 1:
                    mh[("2", t.isoformat())] = {"pink": "2", "hour": t.isoformat(), "temp_avg": 21.0 + k, "temp_min": 20.5 + k,
                                                "temp_max": 21.5 + k, "hum_avg": 45}
        self.sb.db["energy_app_history"].append({"pink": "X5", "period": "month", "period_start": "2026-10-01T00:00:00+02:00",
                                                 "kwh": 310.0, "exact": False})
        self.sb.db["weather_daily"] = [{"day": f"2026-11-0{d}", "t_avg": 8.0, "hdd": 10.0} for d in range(1, 9)]
        self.door = [{"pink": "5", "ts": AT(h, 0).isoformat(), "online": True, "status": {"doorcontact_state": o, "_src": "log"}}
                     for h, o in ((9, True), (10, False), (15, True), (16, False))]

    setUpClass = TestDigest.setUpClass
    tearDownClass = TestDigest.tearDownClass
    tearDown = TestDigest.tearDown
    sender = TestDigest.sender

    def run_at(self, now, environ=None, **o):
        self.sb.db["device_status"] = devices(now, **o) + self.door
        n = len(self.mails)
        r = DG.run_digest(SupabaseRest(self.sb.url, self.sb.secret), now=now,
                          environ=ENV if environ is None else environ, sender=self.sender)
        r["new"] = self.mails[n:]
        return r

    def test_stats_boxes_fit_a_phone(self):
        r = self.run_at(AT(20, 0))
        body = r["new"][0]["email_body"]
        lines = _norm(body)
        self.assertTrue(lines[0].startswith(" ▄▄▄▄"))                                     # warez/NFO fejléc
        self.assertIn('"Napi jelentés" 2026.11.08', body)
        self.assertIn("RELEASE NOTES", body)
        self.assertIn("<-- F27 ENERGY CREW greetz -->", body)
        self.assertIn("estd. 2024", body)
        self.assertIn(">> DASHBOARD: https://kereslek.github.io/f27-energy/", body)
        # telefon: minden doboz- és logósor legfeljebb 44 karakter
        art = [l for l in lines if l[:2].strip()[:1] in set("▄▀░╔║╚┌│└") or l.startswith("  ▄") or l.startswith("  █")]
        self.assertTrue(art and max(len(l) for l in art) <= 44, max(art, key=len))
        # ma 0-20 óra: 6 óra 0 + 14 óra 1,05 = 14,7; tegnap ugyaneddig 20 x 1,05 = 21,0; DoD -30 %
        # a négy kör egy táblázatban (a tulaj választása, 2B); ma 0-20 óra: 14,7 kWh, tegnap ugyaneddig 21,0
        self.assertIn("│ kályha     14,7   -30%    ~11 638 ›      │", body)
        self.assertIn("│ bojler      2,0    +0%     ~1 145 ›      │", body)
        self.assertIn("│ ÖSSZESEN   16,7   -27%    ~12 783        │", body)
        self.assertNotIn("│ ma eddig .:", body)                                     # a körönkénti részletek a dashboardon
        self.assertNotIn("KLÍMA vs KÁLYHA", body)                                   # télen nem fűtünk klímával
        self.assertIn(" Költség ....: ~1 017 Ft ma (▼27% DoD)", body)               # TL;DR
        self.assertNotIn("üres lakás", body)                                       # védőszabály: a szabad Airbnb-nap nem üres
        self.assertNotIn("<<LEGEND>>", body)
        self.assertIn("│ Nagy szoba    20,5|21,0|21,5  -1,0", body)
        self.assertIn("│ Fürdő           --|  --|  --    --", body)                    # hiányzó adatnál sem csúszik el
        self.assertIn("bejárati ajtó: ma 2, tegnap 0", body)
        self.assertIn("│ Kályha  24,4 vs  10,0  +144 %", body)                          # előző hónap (app)
        self.assertIn("│ B-keret ", body)
        self.assertIn("JELMAGYARÁZAT", body)
        # YoY: nov. 1-7. mért B (kályha 25,2 + bojler 2,4 = 27,6 kWh/nap) vs tavaly a 2025.09.10-2026.01.13
        # mérőállások átlaga (1815 kWh / 125 nap = 14,5); kint 8,0 vs 5,0 °C (hőfokhíd 10 vs 13)
        self.assertIn("YoY · TAVALY UGYANEKKOR", body)
        self.assertIn("│ napok     11.01-11.07 (7 nap)", body)
        self.assertIn("│ B idén     27,6 kWh/nap (mért)", body)
        self.assertIn("│ B tavaly   14,5 kWh/nap*", body)
        self.assertIn("│ YoY       +90 %  (kályha + bojler)", body)
        self.assertIn("│ kint      8,0 vs 5,0 °C (idén/tavaly)", body)
        self.assertIn("│ kWh/fok   2,76 vs 1,12  +147 %", body)
        self.assertIn("│ * mérőállás 2025.09.10-01.13 átlag", body)
        # tárgysor: ma 0-20 óra kályha 14,7 + bojler 2,0; tegnap ugyaneddig 21,0 + 2,0
        self.assertEqual(r["new"][0]["subject"], "▓▒░ F27·NRG ░▒▓ 11.08 V » 16,7 kWh » ~1 017 Ft » ▼27% DoD")
        boxed = [l for l in lines if l.startswith("│ ")]
        self.assertFalse([l for l in boxed if l.startswith("│   ") and not l.startswith("│    ")], "nincs tördelt sor a dobozokban")
        self.assertNotIn("\u2014", body)
        self.assertNotIn("\u2013", body)
        html_part = r["new"][0]["email_html"]
        self.assertEqual(html_part.count('href="https://kereslek.github.io/f27-energy/"'), 2)   # gomb felül és alul
        self.assertIn("pre-wrap", html_part)
        self.assertIn("#39ff14", html_part)
        self.assertIn('?kor=k5"', html_part)                                        # a kályha sora a dashboardra visz
        self.assertIn("<details>", html_part)                                       # vasárnap: összecsukott jelmagyarázat
        with open(__import__("os").environ.get("F27_DIGEST_PREVIEW", "/dev/null"), "w", encoding="utf-8") as f:
            f.write(body)

    def test_weekly_gadget_reminder_on_sunday_only(self):
        body = self.run_at(AT(20, 0))["new"][0]["email_body"]              # nov. 8. vasárnap
        self.assertIn("OKOS ESZKÖZÖK · EMLÉKEZTETŐ", body)
        self.assertIn("robotporszívó", body)
        art = [l for l in _norm(body) if l[:1] in "┌│└"]
        self.assertLessEqual(max(len(l) for l in art), 44)
        self.sb.db["alert_log"].clear()
        body = self.run_at(AT(20, 0, d=9))["new"][0]["email_body"]         # hétfő
        self.assertNotIn("OKOS ESZKÖZÖK", body)

    def test_alert_items_open_window_is_short(self):
        T0_ = datetime(2026, 11, 14, 11, 35, tzinfo=timezone.utc)
        logs = [{"ts": T0_.isoformat(), "rule_key": "open_heat:9", "kind": "fired", "channels": "push",
                 "text": "F27: ablak nyitva fűtés közben: Nagy szoba bal ablak 15 perce, közben a kályha fűt (1,0 kW)."},
                {"ts": (T0_ + timedelta(minutes=35)).isoformat(), "rule_key": "open_heat:9", "kind": "resolved",
                 "channels": "push", "text": "F27: megszűnt: Nagy szoba bal ablak becsukva."}]
        it = DG.alert_items(logs, T0_ + timedelta(hours=8))[0]
        self.assertEqual((it["span"], it["what"], it["detail"]),
                         ("12:35-13:10 (35p)", "Nagy szoba bal ablak nyitva fűtés közben", "push: igen · közben a kályha fűt (1,0 kW)"))

    def test_archive_outage_does_not_block_the_mail(self):
        def boom(a, b):
            raise OSError("hálózat")
        WE.archive_daily = boom
        try:
            body = self.run_at(AT(20, 0))["new"][0]["email_body"]
        finally:
            WE.archive_daily = fake_archive
        self.assertNotIn("YoY · TAVALY", body)
        self.assertIn("JELMAGYARÁZAT", body)

    def test_meter_rate_picks_tightest_valid_bracket(self):
        m = [{"date": "2025-02-15", "B": 100}, {"date": "2025-09-10", "B": 300}, {"date": "2025-10-01", "A1": 5, "B": None},
             {"date": "2026-01-13", "B": 550}]
        from datetime import date
        r = RS.meter_rate(m, "B", date(2025, 11, 1), date(2025, 11, 7))
        self.assertEqual((round(r[0], 3), r[1].isoformat(), r[2].isoformat()), (2.0, "2025-09-10", "2026-01-13"))
        self.assertIsNone(RS.meter_rate(m, "B", date(2026, 11, 1), date(2026, 11, 7)))

    def test_without_migration_note(self):
        self.sb.db.pop("metrics_hourly")
        body = self.run_at(AT(20, 0))["new"][0]["email_body"]
        self.assertIn("nincs adat (metrics_hourly:", body)
        self.assertIn("007_history.sql", body)


class PartialBookingAndLinksTest(unittest.TestCase):
    """2026.11.14-i hibajelentés: a Booking-foglalások nem látszanak (csak Airbnb-naptár van bekötve),
    és a körökre koppintva nem volt link."""

    def test_holnap_protective_rule(self):
        """2026.11.15: az Airbnb-export a Bookingról szinkronizált foglalásokat nem tartalmazza (a tulaj
        képernyőképei: dec. 5., 12., 17., 22., 25. az appban szürke, az exportban nincs). Ezért az exportban
        szabad éjszaka nem üres: soha nem mondunk "a lakás üres"-t."""
        from datetime import date
        bk = [{"source": "airbnb", "kind": "reservation", "start_date": "2026-10-30", "end_date": "2026-11-28"},
              {"source": "airbnb", "kind": "reservation", "start_date": "2026-12-26", "end_date": "2026-12-29"}]
        txt = "\n".join(DG.holnap_lines(bk, date(2026, 11, 15), date(2026, 11, 16)))
        self.assertIn("Ma éjjel: Airbnb-vendég; az Airbnb-naptárban szabad ettől: nov. 28. szombat.", txt)
        self.assertIn("Holnap is Airbnb-vendég van", txt)
        # a dec. 5-i (Booking) éjszaka az exportban szabad: nem üres, hanem "Booking-vendég lehet"
        txt = "\n".join(DG.holnap_lines(bk, date(2026, 12, 4), date(2026, 12, 5)))
        self.assertIn("Ma éjjel: az Airbnb-naptárban szabad (Booking-vendég lehet", txt)
        self.assertIn("Booking-vendég lehet: a Bookingról szinkronizált foglalások az exportban nem látszanak", txt)
        self.assertIn("Következő Airbnb-érkezés: dec. 26. szombat 15:00.", txt)
        for bad in ("a lakás üres", "Se érkezés, se távozás", "nincs vendég"):
            self.assertNotIn(bad, txt)
        # zárt (Not available) szakasz: Booking-vendég, a vége holnap
        bk2 = [{"source": "airbnb", "kind": "blocked", "start_date": "2026-11-10", "end_date": "2026-11-29"}]
        self.assertIn("- Távozás 10:00 (Booking-vendég, a naptárban zárt): a zárt szakasz vége",
                      DG.holnap_lines(bk2, date(2026, 11, 28), date(2026, 11, 29)))
        self.assertIn("Holnap is zárt a naptár", "\n".join(DG.holnap_lines(bk2, date(2026, 11, 15), date(2026, 11, 16))))

    def test_circuit_buttons_in_html(self):
        from f27.report_stats import CIRC_HINT, to_html
        h = to_html("a\n" + CIRC_HINT + "\nb", "https://pelda.hu/")
        for k in ("k5", "k7", "k8", "k9"):
            self.assertIn(f'href="https://pelda.hu/?kor={k}"', h)


if __name__ == "__main__":
    unittest.main()
