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
LEARN = CFG.with_name("tanul.json")   # a mérések 3 napra és a megtanult értékek
PRIOR, PW = (2.1, 0.2, 2100), 0.03      # kiindulás a 2026.12.27-i mérésből: teljes hőnél °C/óra, hűlés °C/óra, a radiátor késése mp
T_MIN, T_MAX = 16.0, 24.0
VERSION = 5                    # a naplóból látszik, melyik program futott
IDLE_S, FAST_S = 4.0, 0.7      # kérdezés: alapból, és amíg a hőfok-ablak nyitva van
READ_S, WATCH_S = 60.0, 90.0   # mérés percenként; állítás után ennyi ideig 3 mp-enként, hogy a fűtés indulása is látszódjon

FINE_READ_S = 30.0             # tizedes szabályzásnál ilyen sűrűn mér
MIN_S = 600.0                  # kazánkímélés: a szünet legalább 10 perc
ON_S = 900.0                   # a fűtés legalább 15 perc (a tulaj, 2026.12.27): rövidebb alatt a meleg víz nem ér körbe a radiátorokon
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
            "power": bool(s["power"]), "auto": bool(s["auto_mode"]),
            **({"dif": s["dif"]} if isinstance(s.get("dif"), int) else {})}      # a termosztát saját kapcsolási küszöbe, csak naplózzuk


def is_half(t: float) -> bool:
    return abs(t * 2 - round(t * 2)) < 1e-6


def write_json(path, d):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(d))
    tmp.replace(path)                                        # áramszünetnél sem marad félbevágott fájl


class Model:
    """Tanuló előrejelzés. A radiátor késve melegszik és hűl (tau), a szoba °C/óra változása = g * radiátor - c.
    A tizedre kerekített mérésből becsli a valódi hőfokot, és a saját előzményéből óránként újratanulja g-t, c-t és tau-t."""
    STEP, KEEP = 120.0, 3 * 86400                            # mp; ennyi mérést tart meg
    G0, C0, TAU0 = PRIOR
    TAUS, DEADS = (900, 1500, 2100, 3000, 4200), (1, 2, 4)   # a radiátor késése mp; holtidő 2 perces lépésben

    def __init__(self, path=None):
        self.path, self.h, self.g, self.c, self.tau, self.dead, self.n, self.fit_at, self.saved = path, [], self.G0, self.C0, self.TAU0, 2, 0, 0.0, 0.0
        self.est, self.b, self.rad, self.u = None, 0.0, 0.0, [0.0] * self.dead
        try:
            d = json.loads(path.read_text()) if path else {}
            self.h = [(float(a), float(b), int(c)) for a, b, c in d["h"]]
            g, c, tau, dead = float(d["g"]), float(d["c"]), float(d["tau"]), int(d["dead"])
            if .3 <= g <= 4 and .02 <= c <= .6 and tau in self.TAUS and dead in self.DEADS:
                self.g, self.c, self.tau, self.dead, self.n = g, c, tau, dead, int(d["n"])
        except (OSError, ValueError, KeyError, TypeError):
            self.h = []

    def save(self):
        if self.path:
            write_json(self.path, {"g": self.g, "c": self.c, "tau": self.tau, "dead": self.dead, "n": self.n, "h": self.h})

    def grid(self, since: float) -> list:
        """Egyenletes, 2 perces sor az előzményből; 10 percnél hosszabb kimaradásnál None."""
        out, h = [], [x for x in self.h if x[0] >= since]
        if not h:
            return out
        i, t = 0, h[0][0]
        while t <= h[-1][0]:
            while i + 1 < len(h) and h[i + 1][0] <= t:
                i += 1
            out.append((h[i][1], h[i][2]) if t - h[i][0] <= 600 else None)
            t += self.STEP
        return out

    def add(self, room: float, heat: bool, t: float):
        if self.h and t < self.h[-1][0]:                     # az órát visszaállították: a régi idő nem összevethető
            self.h, self.fit_at, self.saved = [], 0.0, 0.0
        if not self.h or t - self.h[-1][0] >= self.STEP - 1 or self.h[-1][2] != int(heat):
            self.h.append((round(t), room, int(heat)))
            self.h = [x for x in self.h if t - x[0] <= self.KEEP]
        if t - self.fit_at >= 3600:
            self.fit_at = t
            self.learn()
        self.replay(t)
        if t - self.saved >= 600:
            self.saved = t
            self.save()

    def replay(self, t: float):
        """A becsült valódi hőfok, a radiátor hője és a pillanatnyi eltérés (nap, főzés, szél) az elmúlt 6 órából."""
        a, dt = self.STEP / self.tau, self.STEP / 3600
        self.est, self.b, self.rad, self.u = None, 0.0, 0.0, [0.0] * self.dead
        for x in self.grid(t - 6 * 3600):
            u = self.u.pop(0)
            self.u.append(float(x[1]) if x else 0.0)
            self.rad += a * (u - self.rad)
            if self.est is not None:
                self.est += (self.g * self.rad - self.c + self.b) * dt
            if not x:
                continue
            if self.est is None or abs(self.est - x[0]) > .5:
                self.est = x[0]
            fix = max(x[0] - .06 - self.est, min(0.0, x[0] + .06 - self.est))
            self.est += fix
            self.b = max(-.4, min(.4, self.b * .997 + fix))

    def path_of(self, on_s: float, horizon: float = 7200) -> list:
        """A szoba várható hőfoka 2 percenként, ha mostantól on_s mp-ig fűtünk, utána nem."""
        a, dt, r, u, e, out = self.STEP / self.tau, self.STEP / 3600, self.rad, list(self.u), self.est, [self.est]
        for i in range(int(horizon / self.STEP)):
            u.append(1.0 if i * self.STEP < on_s else 0.0)
            r += a * (u.pop(0) - r)
            e += (self.g * r - self.c + self.b) * dt
            out.append(e)
        return out

    def learn(self):
        """g, c, tau és a holtidő az elmúlt 3 napból: 3 órás szakaszok, mindnek saját kezdő hőfokkal és hűlési ütemmel, így a nap és
        a főzés nem látszik fűtésnek. A kiinduló értékhez húzva,
        hogy kevés adatból ne ugorjon; a jobb késést csak akkor veszi át, ha érdemben jobban illik a mérésre."""
        x = self.grid(self.h[-1][0] - self.KEEP) if self.h else []
        L = 90
        if len(x) < L or sum(1 for q in x if q and q[1]) < 5:    # legalább 3 óra, benne legalább 10 perc fűtés
            return
        seg = [i for i in range(0, len(x) - L + 1, 30) if None not in x[i:i + L] and any(q[1] for q in x[max(0, i - 30):i + L])]
        if not seg:
            return
        m1, m2 = (L - 1) / 2, L * (L * L - 1) / 12
        best = None
        for tau in self.TAUS:
            for dead in self.DEADS:
                al, r, s, us, R = self.STEP / tau, 0.0, 0.0, [0.0] * dead, []
                for q in x:
                    r += al * (us.pop(0) - r)
                    us.append(float(q[1]) if q else 0.0)
                    s += r * self.STEP / 3600
                    R.append(s)
                gg, gy, yy = PW, PW * self.G0, PW * self.G0 ** 2
                for i in seg:                                    # szakaszonként levonjuk a saját kezdő hőfokot és a saját ütemet
                    A, Y = R[i:i + L], [q[0] for q in x[i:i + L]]
                    ma, my = sum(A) / L, sum(Y) / L
                    ka = sum((k - m1) * v for k, v in enumerate(A)) / m2
                    ky = sum((k - m1) * v for k, v in enumerate(Y)) / m2
                    for k in range(0, L, 2):
                        u, w = A[k] - ma - ka * (k - m1), Y[k] - my - ky * (k - m1)
                        gg += u * u; gy += u * w; yy += w * w
                g = gy / gg
                err = (yy - g * gy) * (1 + .03 * abs(math.log(tau / self.TAU0)) + .02 * abs(dead - 2))
                if best is None or err < best[0]:
                    n = [i for i in range(1, len(x)) if x[i] and x[i - 1]]   # a hűlés: a teljes hőmérleg maradéka
                    c = (g * (R[-1] - R[0]) - (x[-1][0] - x[0][0])) / (len(x) * self.STEP / 3600) if len(n) > .95 * len(x) else self.c
                    best = (err, g, c, tau, dead)
        if best:                                             # félig a régi, félig az új: egy furcsa nap ne rántsa el
            _, g, c, self.tau, self.dead = best
            self.g, self.c = max(.3, min(4.0, (self.g + g) / 2)), max(.02, min(.6, (self.c + c) / 2))
            self.n += 1

    def info(self) -> dict:
        off = self.path_of(0)
        return {"g": round(self.g, 3), "c": round(self.c, 3), "tau": self.tau, "dead": self.dead, "n": self.n, "b": round(self.b, 3), "est": round(self.est, 3),
                "rad": round(self.rad, 3), "h1": round(off[30], 2), "sor": len(self.h),
                "pk": round(max(off), 3), "lo": round(min(self.path_of(ON_S)), 3)}   # várható csúcs, ha most leáll; várható mélypont, ha most indul


def half_up(t: float) -> float:
    return math.ceil(t * 2 - 1e-6) / 2


class Fine:
    """Tizedes szabályzás, előre: annyit fűt, hogy a leállás után még érkező hővel együtt érjen a cél fölé 0,1-del, és akkor indul,
    hogy a radiátor késése alatt se hűljön a cél alá 0,1-nél többet. Előrejelzés nélkül a mért hőfok +-0,1-es határa dönt."""
    def __init__(self, path=None, model=None):
        self.model = model
        self.path, self.goal, self.sp, self.want, self.since, self.esc_at = path, None, None, None, 0.0, 0.0
        self.up = self.dn = 0
        self.at = 0.0                                        # az utolsó váltás ideje (epoch): a pihenő újraindítás után is számít
        self.until = None                                    # eddig tart (epoch mp); None: amíg mást nem kérnek
        self.ok = set()
        self.why = None                                      # az utolsó váltás oka, a naplónak
        self.go, self.cut, self.hot, self.rise = 0.0, None, False, False       # tanult: ennyivel kell a szoba fölé állítani, hogy induljon; a beállítotthoz képest hol áll le magától
        try:
            d = json.loads(path.read_text()) if path else {}
            self.go, self.cut = float(d.get("go", 0)), d.get("cut")
            if T_MIN < float(d["goal"]) < T_MAX:
                self.goal, self.sp, self.want, self.up, self.dn = float(d["goal"]), float(d["sp"]), bool(d["want"]), int(d["up"]), int(d["dn"])
                self.until, self.at = d.get("until"), float(d.get("at", 0))
                self.since = self.esc_at = time.monotonic() - max(0.0, time.time() - self.at)
                self.ok = {self.sp, float(d.get("was", self.sp))}
                if self.want:
                    self.up = max(0, round((self.sp - half_up(self.goal)) * 2))   # futó fűtés közben ne lépjen lejjebb
        except (OSError, ValueError, KeyError, TypeError):
            self.goal = None

    def save(self):
        if self.path:
            write_json(self.path, {"goal": self.goal, "sp": self.sp, "want": self.want, "up": self.up, "dn": self.dn, "until": self.until,
                                   "was": next(iter(self.ok - {self.sp}), self.sp), "at": self.at,
                                   "go": self.go, "cut": self.cut})

    def drop(self):
        self.goal, self.until, self.up, self.dn = None, None, 0, 0
        self.save()

    def level(self) -> float:
        g = self.goal
        if self.want:
            return min(T_MAX, math.floor((g + 1) * 2 + 1e-6) / 2, half_up(g) + self.up * .5)
        return max(T_MIN, math.ceil((g - 1) * 2 - 1e-6) / 2, math.ceil(g * 2 - 1e-6) / 2 - .5 - self.dn * .5)

    def begin(self, room: float):
        """Fűtés indul: alulról, a legkisebb olyan fél fokkal, amelyik a tanultak szerint elindítja, és amelyiknél a szoba a cél + 0,1-ig
        nem állítja le magától. Így ha a Kali közben kiesik, a termosztát a cél közelében tart."""
        self.up, self.hot = 0, False
        while self.up < 2 and (self.level() - room < self.go - 1e-6 or self.cut is not None and self.goal + .1 >= self.level() + self.cut - 1e-6):
            self.up += 1

    def start(self, goal: float, p: dict, now: float, until: float | None = None) -> float:
        self.until = until
        self.goal, self.want, self.since, self.esc_at, self.up, self.dn = goal, p["room_c"] < goal - 1e-6, now, now, 0, 0
        self.at, self.why = time.time(), "kert"
        if self.want:
            self.begin(p["room_c"])
        self.sp = self.level()
        self.rise = self.sp > p["set_c"]                     # csak a valódi, alulról ráállított indításból tanul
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
        smart = bool(self.model and self.model.est is not None)
        rest = now - self.since >= (ON_S if self.want else MIN_S)
        off, on = d >= .1, d <= -.1                          # a mért határok; előrejelzéssel hamarabb lép
        if smart:
            m, g = self.model, self.goal
            free = m.path_of(0)
            if self.want:
                off = off or max(free) >= g + .07            # ami még a radiátorban van, elég a felső határig
            else:
                on = d <= -.2 or max(free[:20]) < g - .03 and min(m.path_of(ON_S)) <= g - .1   # most kell indulni, különben alámegy
        gap = round(p["room_c"] - self.sp, 1)
        mine = p["set_c"] == self.sp                          # már átvette, amit kértünk
        if self.want and mine and p["heat"]:
            if not self.hot:
                self.go = min(self.go, max(0.0, -gap))
            elif self.cut is not None and gap >= self.cut:
                self.cut = round(gap + .1, 1)
            self.hot = True
        quit_ = self.want and mine and self.hot and not p["heat"]   # a termosztát magától állt le
        if quit_:
            self.cut, self.hot = max(-.5, gap), False
        if self.want and ((off or quit_) and rest or d >= .5) or not self.want and on and rest:
            if self.want:
                self.why = "tul_meleg" if d >= .5 else "termosztat_ki" if quit_ else "mert_ki" if d >= .1 else "elore_ki"
            else:
                self.why = "mert_be" if d <= (-.2 if smart else -.1) else "elore_be"
            self.want, self.since, self.esc_at, self.at = not self.want, now, now, time.time()
            self.dn = 0
            if self.want:
                self.begin(p["room_c"])
                self.rise = self.level() > p["set_c"]
        elif quit_:                                          # túl korán: feljebb, hogy a meleg víz körbeérjen
            self.up, self.esc_at, self.why = min(self.up + 1, 2), now, "koran_leallt"
        elif now - self.esc_at >= ESC_S and p["heat"] != self.want and (smart or (d < .1 if self.want else d > 0)):
            self.esc_at, self.why = now, "nem_indult" if self.want else "nem_allt_le"
            if self.want:
                if mine and not self.hot and self.rise:
                    self.go = min(1.0, max(self.go, round(.1 - gap, 1)))   # ennyi kevés volt az induláshoz
                self.up, self.rise = min(self.up + 1, 2), True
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
        self.m = None
        self.p, self.ack = None, None                        # elküldésre váró mérés és visszajelzés; hiba után újra megy

    def local(self):
        """Mérés és tizedes szabályzás: csak a helyi hálózat kell hozzá, internet nélkül is fut."""
        if self.clock() < self.next_read:
            return
        watch = self.clock() < self.watch_until
        self.next_read = self.clock() + (3 if watch else FINE_READ_S if self.fine.goal is not None else READ_S)
        had = self.fine.goal
        p = self.th.read()
        m = self.fine.model
        if m and p["power"] and 5 <= p["room_c"] <= 35:
            try:
                m.add(p["room_c"], p["heat"], time.time())
                self.m = m.info()
            except Exception as e:  # noqa: BLE001 (az előrejelzés hibája nem állíthatja meg a szabályzást)
                m.est, self.m = None, None
                print("előrejelzés nélkül:", type(e).__name__, e, flush=True)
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
        f, why = self.fine, self.fine.why
        p = {**p, "m": {**(self.m or {}), "go": f.go, "v": VERSION, **({} if f.cut is None else {"cut": f.cut}), **({"dif": p["dif"]} if "dif" in p else {})}}
        if why:
            p["why"] = why
        r = self.api.call("heat_push", {"p": p, "p_ack": self.ack})
        if (p["set_c"], p["heat"], p["power"]) != self.last or self.ack:
            print("szoba", p["room_c"], "| beállítva", p["set_c"], *(["| cél", p["goal"]] if "goal" in p else []), "| fűt", p["heat"], "|",
                  self.ack["note"] if self.ack else r.get("r"), flush=True)
        if f.why == why:
            f.why = None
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
    b, bad = Bridge(api, Thermostat(), fine=Fine(GOAL, Model(LEARN))), 0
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
