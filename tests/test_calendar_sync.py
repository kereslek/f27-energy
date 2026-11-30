"""A védőszabály enyhítése (a tulaj döntése, 2026.11.30, „b”): szabad éjszaka csak akkor „valószínűleg üres”,
ha az Airbnb- ÉS a Booking-naptár is friss (calendar_sync), és egyikben sincs rajta esemény."""
from datetime import date, datetime, timedelta, timezone

from f27 import bookings as B
from f27 import digest as D
from f27.supa import SupabaseError

NOW = datetime(2026, 11, 30, 18, 0, tzinfo=timezone.utc)


class SB:
    def __init__(self, rows=None, fail=False):
        self.rows, self.fail, self.up = rows or [], fail, []

    def select(self, table, cols="*", **f):
        if self.fail:
            raise SupabaseError("PGRST205", "nincs tábla")
        return self.rows

    def upsert(self, table, rows, on_conflict):
        if self.fail:
            raise SupabaseError("PGRST205", "nincs tábla")
        self.up += rows


def ago(h):
    return (NOW - timedelta(hours=h)).isoformat()


def test_fresh_needs_both_sources_recent():
    assert B.calendars_fresh(SB([{"source": "airbnb", "synced_at": ago(1)}, {"source": "booking", "synced_at": ago(0.5)}]), NOW)
    assert not B.calendars_fresh(SB([{"source": "airbnb", "synced_at": ago(1)}]), NOW)
    assert not B.calendars_fresh(SB([{"source": "airbnb", "synced_at": ago(1)}, {"source": "booking", "synced_at": ago(4)}]), NOW)
    assert not B.calendars_fresh(SB(fail=True), NOW)


def test_mark_synced_quiet_without_table():
    B.mark_synced(SB(fail=True), "airbnb", NOW)
    sb = SB()
    B.mark_synced(sb, "booking", NOW)
    assert sb.up and sb.up[0]["source"] == "booking"


def test_holnap_lines_wording():
    today, tom = date(2026, 11, 30), date(2026, 12, 1)
    books = [{"source": "booking", "kind": "reservation", "start_date": "2026-12-05", "end_date": "2026-12-07"}]
    strict = "\n".join(D.holnap_lines(books, today, tom))
    assert "Booking-vendég lehet" in strict and "valószínűleg üres" not in strict
    relaxed = "\n".join(D.holnap_lines(books, today, tom, likely=True))
    assert "mindkét naptárban (Airbnb, Booking) szabad, valószínűleg üres" in relaxed
    assert "Következő érkezés" in relaxed
    busy = [{"source": "booking", "kind": "reservation", "start_date": "2026-11-29", "end_date": "2026-12-02"}]
    assert "Booking-vendég" in "\n".join(D.holnap_lines(busy, today, tom, likely=True))
