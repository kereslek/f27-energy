"""O2B: e-mail, ha az otthoni Linux gép (a gázfűtés-termosztát olvasója) 8 órája nem jelentkezik.

Az adatgyűjtő minden köre hívja (f27.collect); a GitHub a félórás időzítőből naponta csak 4-5 kört futtat le, ezért a
levél a 8. óra után, a következő lefutó körben megy (jellemzően 0-8 óra késéssel). Leállásonként egy levél, és egy
rövid, amikor a gép újra jelentkezik. Csak jelez, semmit nem állít. A visszaadott note nem tartalmaz értéket.
"""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

from .site import SITE
from .supa import SupabaseError, SupabaseRest

LIMIT = timedelta(hours=8)
KEY = "heat_silent"


def message(last: datetime, now: datetime, back: bool) -> dict:
    t = f"{last.astimezone(SITE.tz):%m.%d. %H:%M}"
    if back:
        return {"subject": f"{SITE.tag}: a Linux gép újra jelentkezik",
                "email_body": f"A gázfűtés adatai újra jönnek, a legutóbbi: {t}. A dashboardról megint állítható a hőfok.\n\n{SITE.map_url}\n"}
    h = int((now - last).total_seconds() // 3600)
    return {"subject": f"{SITE.tag}: a Linux gép {h} órája nem jelentkezik",
            "email_body": (f"A gázfűtés utolsó adata: {t}.\n\nMit jelent ez?\n"
                           "- A fali termosztát magától tovább fűt, az utoljára beállított fél fokot tartja. A falon kézzel állítható.\n"
                           "- A dashboardról most nem állítható a hőfok.\n"
                           "- Ha a gép áll, a tizedes szabályzás is áll. Ha csak az internet ment el, az tovább fut.\n\n"
                           "Mit nézz meg?\n1. Megy-e a Linux gép, és van-e rajta internet.\n2. Megy-e a wifi, és a termosztát kijelzője világít-e.\n"
                           "3. Ha nem találod a hibát, indítsd újra a gépet, a program magától elindul.\n\n"
                           f"Ha újra jelentkezik, írok még egy levelet.\n\n{SITE.map_url}\n")}


def run_heat_watch(sb: SupabaseRest, now: datetime | None = None, environ=None, sender=None) -> dict:
    from .alerts import email_ready, parse_ts, send_email
    now = now or datetime.now(timezone.utc)
    environ = os.environ if environ is None else environ
    res = {"sent": False, "note": "Gázfűtés-figyelő: rendben.", "error": False}
    try:
        rows = sb.select("device_latest", "ts", pink="eq.H1")
        last = parse_ts(rows[0]["ts"]) if rows else None
        if last is None:
            res["note"] = "Gázfűtés-figyelő: még nincs adat."
            return res
        silent = now - last >= LIMIT
        log = sb.select("alert_log", "kind", rule_key=f"eq.{KEY}", order="ts.desc,id.desc", limit="1")
        told = bool(log) and log[0]["kind"] == "fired"
        if silent == told:
            if silent:
                res["note"] = "Gázfűtés-figyelő: a gép hallgat, a levél már elment."
            return res
        if not email_ready(environ):
            res["note"], res["error"] = "Gázfűtés-figyelő: levél kellene, de nincs beállított e-mail.", True
            return res
        msg = message(last, now, back=not silent)
        kind = "fired" if silent else "resolved"
        try:
            (sender or send_email)(msg, environ)
        except Exception as e:              # a szöveg címet vagy hosztot is tartalmazhatna
            res["note"], res["error"] = f"Gázfűtés-figyelő: küldési hiba ({type(e).__name__}), a következő kör újra próbálja.", True
            return res
        res["sent"] = True
        res["note"] = "Gázfűtés-figyelő: levél elküldve."
        sb.insert("alert_log", [{"rule_key": KEY, "kind": kind, "text": msg["subject"], "channels": "email", "ts": now.isoformat()}])
    except SupabaseError as e:
        res["note"], res["error"] = res["note"] + f" Adatbázis-hiba ({e}).", True
    return res
