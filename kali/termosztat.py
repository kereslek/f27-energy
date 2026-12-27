#!/usr/bin/env python3
"""Computherm E400RF (O2B) <-> dashboard, az otthoni Kali gépről, folyamatosan (systemd szolgáltatás, kali/telepit.sh).

Percenként kiolvassa a termosztátot a helyi hálózaton (Hysen / Broadlink protokoll, UDP), és elküldi (heat_push).
Közben pár másodpercenként megkérdezi, van-e megerősített hőfok-kérés (heat_poll); ha a dashboardon nyitva a hőfok-ablak,
sűrűbben. A kérést azonnal beállítja: csak a hőfokot, 16 és 24 °C között. Mást (ki-be kapcsolás, heti program, zár) soha.
A termosztát csak fél fokot ismer. Tizedes kérésnél (pl. 21,7) a Fine osztály a tizedre mért hőfok szerint vált a szomszédos
fél fokok közt, kérésre csak megadott ideig; fél fokos célnál is kérhető. Ha valaki a falon, a gyári appban vagy a heti programmal átállítja, az nyer, és a tizedes szabályzás leáll.
Beállítás: config.json ugyanebben a mappában (url, key, token); a token csak ezen a gépen van meg.
"""
import http.client
import json
import math
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

CFG = Path(__file__).resolve().parent / "config.json"
GOAL = CFG.with_name("cel.json")   # a tizedes cél újraindítás után is megmarad
T_MIN, T_MAX = 16.0, 24.0
IDLE_S, FAST_S = 4.0, 0.7      # kérdezés: alapból, és amíg a hőfok-ablak nyitva van
READ_S, WATCH_S = 60.0, 90.0   # mérés percenként; állítás után ennyi ideig 3 mp-enként, hogy a fűtés indulása is látszódjon

FINE_READ_S = 30.0             # tizedes szabályzásnál ilyen sűrűn mér
MIN_S = 600.0                  # kazánkímélés: fűtés és szünet is legalább 10 perc
ESC_S = 120.0                  # ha ennyi idő után sem azt teszi, amit kell, fél fokkal tovább lép (legfeljebb a cél +-1 foka)


class Api:
    """Egyetlen, nyitva tartott HTTPS-kapcsolat: nincs kérésenként új kézfogás."""
    def __init__(self, cfg: dict):
        u = urlsplit(cfg["url"])
        self.cls = http.client.HTTPSConnection if u.scheme == "https" else http.client.HTTPConnection
        self.host, self.cfg, self.c = u.netloc, cfg, None

    def call(self, fn: str, body: dict) -> dict:
        data = json.dumps({"p_key": self.cfg["token"], **body}).encode()
        for again in (True, False):
            fresh = self.c is None
            try:
                self.c = self.c or self.cls(self.host, timeout=15)
                self.c.request("POST", "/rest/v1/rpc/" + fn, data,
                               {"apikey": self.cfg["key"], "Content-Type": "application/json"})
                r = self.c.getresponse()
                txt = r.read().decode("utf-8", "replace")
                break
            except (http.client.RemoteDisconnected, BrokenPipeError, ConnectionResetError):
                self.close()   # a szerver lezárta a tétlen kapcsolatot: egyszer újra, de csak ha nem friss volt
                if fresh or not again:
                    raise
            except Exception:
                self.close()
                raise
        if r.status != 200:
            raise RuntimeError(f"a dashboard elutasította (HTTP {r.status}): {txt[:200]}")
        return json.loads(txt)

    def close(self):
        if self.c:
            self.c.close()
        self.c = None


class Thermostat:
    """A megtalált és hitelesített eszköz nyitva marad; hiba után újra megkeressük (előbb az ismert címén)."""
    def __init__(self):
        self.dev, self.host = None, None

    def get(self):
        if self.dev:
            return self.dev
        import broadlink
        found = []
        if self.host:
            try:
                found = [broadlink.hello(self.host, timeout=3)]
            except Exception:  # noqa: BLE001 (új címet kaphatott: teljes keresés)
                pass
        for wait in (5, 10):
            found = [d for d in found if d.type == "HYS"] or broadlink.discover(timeout=wait)
        found = [d for d in found if d.type == "HYS"]
        if not found:
            raise RuntimeError("nem találom a termosztátot a hálózaton")
        found[0].auth()
        self.dev, self.host = found[0], found[0].host[0]
        return self.dev

    def read(self) -> dict:
        try:
            return payload(self.get().get_full_status())
        except Exception:
            self.dev = None
            raise


def payload(s: dict) -> dict:
    return {"room_c": float(s["room_temp"]), "set_c": float(s["thermostat_temp"]), "heat": bool(s["active"]),
            "power": bool(s["power"]), "auto": bool(s["auto_mode"])}


def is_half(t: float) -> bool:
    return abs(t * 2 - round(t * 2)) < 1e-6


class Fine:
    """Tizedes szabályzás: fűt, amíg a szoba a cél + 0,1-et el nem éri, szünet, amíg a cél - 0,1-re nem hűl."""
    def __init__(self, path=None):
        self.path, self.goal, self.sp, self.want, self.since, self.esc_at = path, None, None, None, 0.0, 0.0
        self.up = self.dn = 0
        self.until = None                                    # eddig tart (epoch mp); None: amíg mást nem kérnek
        self.ok = set()
        try:
            d = json.loads(path.read_text()) if path else {}
            if T_MIN < float(d["goal"]) < T_MAX:
                self.goal, self.sp, self.want, self.up, self.dn = float(d["goal"]), float(d["sp"]), bool(d["want"]), int(d["up"]), int(d["dn"])
                self.until = d.get("until")
                self.ok = {self.sp, float(d.get("was", self.sp))}
        except (OSError, ValueError, KeyError, TypeError):
            self.goal = None

    def save(self):
        if self.path:
            self.path.write_text(json.dumps({"goal": self.goal, "sp": self.sp, "want": self.want, "up": self.up, "dn": self.dn, "until": self.until,
                                             "was": next(iter(self.ok - {self.sp}), self.sp)}))

    def drop(self):
        self.goal, self.until, self.up, self.dn = None, None, 0, 0
        self.save()

    def level(self) -> float:
        g = self.goal
        if self.want:
            return min(T_MAX, math.floor((g + 1) * 2 + 1e-6) / 2, math.floor(g * 2 + 1e-6) / 2 + .5 + self.up * .5)
        return max(T_MIN, math.ceil((g - 1) * 2 - 1e-6) / 2, math.ceil(g * 2 - 1e-6) / 2 - .5 - self.dn * .5)

    def start(self, goal: float, p: dict, now: float, until: float | None = None) -> float:
        self.until = until
        self.goal, self.want, self.since, self.esc_at, self.up, self.dn = goal, p["room_c"] < goal - 1e-6, now, now, 0, 0
        self.sp = self.level()
        self.ok = {p["set_c"], self.sp}
        self.save()
        return self.sp

    def decide(self, p: dict, now: float) -> float | None:
        """Az új beállítás, ha állítani kell."""
        if self.goal is None:
            return None
        if not p["power"] or p["set_c"] not in self.ok:      # kikapcsolták, vagy valaki más állította: ő nyer
            self.drop()
            return None
        if not 5 <= p["room_c"] <= 35:                       # hibás mérésre nem szabályozunk
            return None
        d, old = round(p["room_c"] - self.goal, 1), self.sp
        rest = now - self.since >= MIN_S
        if self.want and (d >= .1 and rest or d >= .5) or not self.want and d <= -.1 and rest:
            self.want, self.since, self.esc_at = not self.want, now, now
        elif now - self.esc_at >= ESC_S and p["heat"] != self.want and (d < 0 if self.want else d > 0):
            self.esc_at = now
            if self.want:
                self.up = min(self.up + 1, 2)
            else:
                self.dn = min(self.dn + 1, 2)
        self.sp = self.level()
        if self.sp == p["set_c"]:
            self.ok = {self.sp}
            if self.sp != old:
                self.save()
            return None
        self.ok = {p["set_c"], self.sp}                      # amíg a termosztát át nem veszi, a régi érték is a miénk
        self.save()
        return self.sp


def set_checked(th, t: float, sleep=time.sleep) -> tuple[bool, str, dict | None]:
    """Fél fokos érték beállítása és visszaolvasása. Wifi-hibánál legfeljebb háromszor próbálja; előbb mindig visszaolvas."""
    p, err, sent = None, None, False
    if not T_MIN <= t <= T_MAX or not is_half(t):
        return False, "tiltott hőfok", p
    for _ in range(3):
        try:
            p = th.read()
            if not p["power"]:
                return False, "a termosztát ki van kapcsolva", p
            if p["set_c"] == t:
                return True, "beállítva" if sent else "már ennyire volt állítva", p
            sent = True
            th.get().set_temp(t)
            for wait in (0.2, 0.5, 1, 2, 3):
                sleep(wait)
                p = th.read()
                if p["set_c"] == t:
                    return True, "beállítva", p
            return False, f"a termosztát {p['set_c']} fokot mutat", p
        except Exception as e:  # noqa: BLE001 (elveszett csomag: újra)
            err = e
            sleep(0.5)
    return False, f"nem sikerült ({type(err).__name__})", p


def apply(th, cmd: dict, fine: Fine, now: float = 0.0, sleep=time.sleep) -> tuple[dict, dict | None]:
    """Egy megerősített kérés a dashboardról. (visszajelzés, friss mérés)"""
    def res(ok, note, p=None):
        return {"id": cmd.get("id"), "ok": ok, "note": note}, p
    try:
        t = round(float(cmd["temp"]), 1)
    except (KeyError, TypeError, ValueError):
        return res(False, "hibás kérés")
    if not T_MIN <= t <= T_MAX:
        return res(False, "tiltott hőfok")
    if cmd.get("fine") and not T_MIN < t < T_MAX:
        return res(False, "tizedes szabályzás 16,1 és 23,9 fok között mehet")
    if is_half(t) and not cmd.get("fine"):
        ok, note, p = set_checked(th, t, sleep)
        if ok:
            fine.drop()
        return res(ok, note, p)
    p = None
    for _ in range(3):
        try:
            p = th.read()
            break
        except Exception:  # noqa: BLE001
            sleep(0.5)
    if not p:
        return res(False, "a termosztát nem válaszol")
    if not p["power"]:
        return res(False, "a termosztát ki van kapcsolva", p)
    ok, note, q = set_checked(th, fine.start(t, p, now, time.time() + cmd["hours"] * 3600 if cmd.get("hours") else None), sleep)
    if not ok:
        fine.drop()
    return res(ok, note, q or p)


class Bridge:
    def __init__(self, api, th, clock=time.monotonic, sleep=time.sleep, fine=None):
        self.api, self.th, self.clock, self.sleep, self.fine = api, th, clock, sleep, fine or Fine()
        self.next_read, self.watch_until, self.quick, self.last = 0.0, 0.0, False, None
        self.p, self.ack = None, None                        # elküldésre váró mérés és visszajelzés; hiba után újra megy

    def local(self):
        """Mérés és tizedes szabályzás: csak a helyi hálózat kell hozzá, internet nélkül is fut."""
        if self.clock() < self.next_read:
            return
        watch = self.clock() < self.watch_until
        self.next_read = self.clock() + (3 if watch else FINE_READ_S if self.fine.goal is not None else READ_S)
        had = self.fine.goal
        p = self.th.read()
        sp = self.fine.decide(p, self.clock())
        if had is not None and self.fine.goal is None:
            print("a tizedes szabályzás leállt: a termosztátot máshonnan állították", flush=True)
        if self.fine.goal is not None and self.fine.until and time.time() >= self.fine.until:
            ok, _, q = set_checked(self.th, round(self.fine.goal * 2) / 2, self.sleep)   # letelt: innen a termosztát szabályoz
            p = q or p
            if ok:
                self.fine.drop()
                print("a tizedes szabályzás ideje letelt", flush=True)
        elif sp is not None:
            p = set_checked(self.th, sp, self.sleep)[2] or p
        if not watch or (p["set_c"], p["heat"], p["power"]) != self.last or had != self.fine.goal:
            self.p = p

    def push(self):
        """A várakozó mérés elküldése; None vagy a közben érkezett parancs."""
        if not self.p:
            return None
        p = self.p if self.fine.goal is None else {**self.p, "goal": self.fine.goal, "until": self.fine.until and int(self.fine.until)}
        r = self.api.call("heat_push", {"p": p, "p_ack": self.ack})
        if (p["set_c"], p["heat"], p["power"]) != self.last or self.ack:
            print("szoba", p["room_c"], "| beállítva", p["set_c"], *(["| cél", p["goal"]] if "goal" in p else []), "| fűt", p["heat"], "|",
                  self.ack["note"] if self.ack else r.get("r"), flush=True)
        self.last, self.p, self.ack = (p["set_c"], p["heat"], p["power"]), None, None
        return r.get("cmd")

    def remote(self):
        cmd = self.push()
        if not cmd:
            r = self.api.call("heat_poll", {"p_v": 2})
            self.quick, cmd = bool(r.get("fast")), r.get("cmd")
        while cmd:
            self.ack, p = apply(self.th, cmd, self.fine, self.clock(), self.sleep)
            self.watch_until, self.next_read = self.clock() + WATCH_S, self.clock() + 2
            self.p = p or self.th.read()     # ha ez sem megy, a visszajelzés a következő sikeres méréssel megy el
            cmd = self.push()

    def step(self) -> float:
        """Egy kör; visszaadja, mennyit várjunk a következőig. A szerver hibája nem állítja meg a szabályzást, és fordítva."""
        err = None
        for f in (self.local, self.remote):
            try:
                f()
            except Exception as e:  # noqa: BLE001
                err = err or e
        if err:
            raise err
        return FAST_S if self.quick or self.clock() < self.watch_until else IDLE_S


def main() -> int:
    api = Api(json.loads(CFG.read_text()))
    b, bad = Bridge(api, Thermostat(), fine=Fine(GOAL)), 0
    while True:
        try:
            wait, bad = b.step(), 0
        except Exception as e:  # noqa: BLE001 (net- vagy eszközhiba: egyre ritkábban újra)
            bad += 1
            wait = min(30, 5 * bad)
            if bad in (1, 5) or bad % 60 == 0:
                print("HIBA:", type(e).__name__, e, flush=True)
        time.sleep(wait)


if __name__ == "__main__":
    sys.exit(main())
