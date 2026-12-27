#!/usr/bin/env python3
"""Computherm E400RF (O2B) <-> dashboard, az otthoni Kali gépről, folyamatosan (systemd szolgáltatás, kali/telepit.sh).

Percenként kiolvassa a termosztátot a helyi hálózaton (Hysen / Broadlink protokoll, UDP), és elküldi (heat_push).
Közben pár másodpercenként megkérdezi, van-e megerősített hőfok-kérés (heat_poll); ha a dashboardon nyitva a hőfok-ablak,
sűrűbben. A kérést azonnal beállítja: csak a hőfokot, 16 és 24 °C között. Mást (ki-be kapcsolás, heti program, zár) soha.
Beállítás: config.json ugyanebben a mappában (url, key, token); a token csak ezen a gépen van meg.
"""
import http.client
import json
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

CFG = Path(__file__).resolve().parent / "config.json"
T_MIN, T_MAX = 16.0, 24.0
IDLE_S, FAST_S = 4.0, 0.7      # kérdezés: alapból, és amíg a hőfok-ablak nyitva van
READ_S, WATCH_S = 60.0, 90.0   # mérés percenként; állítás után ennyi ideig 3 mp-enként, hogy a fűtés indulása is látszódjon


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


def apply(th, cmd: dict, sleep=time.sleep) -> tuple[dict, dict | None]:
    """Egy parancs: ellenőrzés, állítás, visszaolvasás, amíg át nem áll. (visszajelzés, friss mérés)
    Wifi-hibánál legfeljebb háromszor próbálja; előbb mindig visszaolvas, így ugyanazt nem küldi el fölöslegesen."""
    p, err = None, None

    def res(ok, note):
        return {"id": cmd.get("id"), "ok": ok, "note": note}
    try:
        t = float(cmd["temp"])
    except (KeyError, TypeError, ValueError):
        return res(False, "hibás kérés"), p
    if not T_MIN <= t <= T_MAX or t * 2 != int(t * 2):
        return res(False, "tiltott hőfok"), p
    sent = False
    for _ in range(3):
        try:
            p = th.read()
            if not p["power"]:
                return res(False, "a termosztát ki van kapcsolva"), p
            if p["set_c"] == t:
                return res(True, "beállítva" if sent else "már ennyire volt állítva"), p
            sent = True
            th.get().set_temp(t)
            for wait in (0.2, 0.5, 1, 2, 3):
                sleep(wait)
                p = th.read()
                if p["set_c"] == t:
                    return res(True, "beállítva"), p
            return res(False, f"a termosztát {p['set_c']} fokot mutat"), p
        except Exception as e:  # noqa: BLE001 (elveszett csomag: újra)
            err = e
            sleep(0.5)
    return res(False, f"nem sikerült ({type(err).__name__})"), p


class Bridge:
    def __init__(self, api, th, clock=time.monotonic, sleep=time.sleep):
        self.api, self.th, self.clock, self.sleep = api, th, clock, sleep
        self.next_read, self.watch_until, self.fast, self.last = 0.0, 0.0, False, None

    def push(self, p: dict, ack: dict | None = None):
        r = self.api.call("heat_push", {"p": p, "p_ack": ack})
        if (p["set_c"], p["heat"], p["power"]) != self.last or ack:
            print("szoba", p["room_c"], "| beállítva", p["set_c"], "| fűt", p["heat"], "|", ack["note"] if ack else r.get("r"), flush=True)
        self.last = (p["set_c"], p["heat"], p["power"])
        return r.get("cmd")

    def do(self, cmd: dict):
        while cmd:
            ack, p = apply(self.th, cmd, self.sleep)
            p = p or self.th.read()       # ha ez sem megy, a parancsot az adatbázis zárja le hibával
            cmd = self.push(p, ack)
            self.watch_until = self.clock() + WATCH_S
            self.next_read = self.clock() + 2

    def step(self) -> float:
        """Egy kör; visszaadja, mennyit várjunk a következőig."""
        r = self.api.call("heat_poll", {})
        self.fast = bool(r.get("fast"))
        if r.get("cmd"):
            self.do(r["cmd"])
        elif self.clock() >= self.next_read:
            watch = self.clock() < self.watch_until
            self.next_read = self.clock() + (3 if watch else READ_S)
            p = self.th.read()
            if not watch or (p["set_c"], p["heat"], p["power"]) != self.last:
                self.do(self.push(p))
        return FAST_S if self.fast or self.clock() < self.watch_until else IDLE_S


def main() -> int:
    api = Api(json.loads(CFG.read_text()))
    b, bad = Bridge(api, Thermostat()), 0
    while True:
        try:
            wait, bad = b.step(), 0
        except Exception as e:  # noqa: BLE001 (net- vagy eszközhiba: egyre ritkábban újra)
            bad += 1
            wait = min(60, 5 * bad)
            if bad in (1, 5) or bad % 60 == 0:
                print("HIBA:", type(e).__name__, e, flush=True)
        time.sleep(wait)


if __name__ == "__main__":
    sys.exit(main())
