"""O2B hőfokállítás: mennyi idő a küldéstől a visszajelzésig? A valódi kali/termosztat.py fut egy mű-szerver és egy mű-termosztát
ellen, valós idejű hálózati késésekkel és hibákkal. Valódi eszközhöz nem nyúl.   python tools/heat_sim.py   (kb. 50 mp)"""
import importlib.util
import json
import random
import statistics as st
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

spec = importlib.util.spec_from_file_location("t", Path(__file__).resolve().parents[1] / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
T.print = lambda *a, **k: None


class World:
    """Egy lakás: szerver + termosztát + a Kali híd-szála."""
    def __init__(self, seed, drop=0.0, wifi=0.0, wake=True):
        self.r, self.drop, self.wifi, self.wake, self.lock = random.Random(seed), drop, wifi, wake, threading.Lock()
        self.cmd, self.wake_until, self.n, self.t, self.sets, self.stop = {}, 0, 0, 21.5, 0, False
        w = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            def log_message(self, *a): pass
            def do_POST(self):
                b = json.loads(self.rfile.read(int(self.headers["Content-Length"]))); w.n += 1
                if w.r.random() < w.drop:
                    self.close_connection = True; self.connection.close(); return
                time.sleep(w.r.uniform(.05, .16))
                with w.lock:
                    c, out = w.cmd, {"r": "ok", "cmd": None, "fast": time.time() < w.wake_until}
                    a = b.get("p_ack")
                    if a and a["id"] == c.get("id"): c.update(status="done" if a["ok"] else "error", done=time.time())
                    if c.get("status") == "queued": c["status"] = "running"; out["cmd"] = {"id": c["id"], "temp": c["temp"]}
                o = json.dumps(out).encode()
                try: self.send_response(200); self.send_header("Content-Length", str(len(o))); self.end_headers(); self.wfile.write(o)
                except OSError: pass
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H); self.srv.daemon_threads = True
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        th = T.Thermostat(); th.get = lambda: self
        self.b = T.Bridge(T.Api({"url": f"http://127.0.0.1:{self.srv.server_port}", "key": "k", "token": "t"}), th)
        threading.Thread(target=self.loop, daemon=True).start()

    def loop(self):                                    # ugyanaz, mint a main(), csak leállítható
        bad = 0
        while not self.stop:
            try: wait, bad = self.b.step(), 0
            except Exception: bad += 1; wait = min(60, 5 * bad)
            time.sleep(wait)

    def net(self):
        time.sleep(self.r.uniform(.04, .25))
        if self.r.random() < self.wifi: time.sleep(1); raise TimeoutError
    def set_temp(self, t): self.net(); self.t = t; self.sets += 1
    def get_full_status(self): self.net(); return {"room_temp": 21.4, "thermostat_temp": self.t, "active": 1, "power": 1, "auto_mode": 0}

    def user(self, i):                                 # ablak nyitása, tekerés 3-6 mp, küldés, félmásodpercenként kérdez
        if self.wake: self.wake_until = time.time() + 180
        time.sleep(self.r.uniform(3, 6))
        t0 = time.time()
        with self.lock: self.cmd = {"id": i, "temp": 22 if i % 2 else 21.5, "status": "queued"}
        while time.time() - t0 < 25:
            time.sleep(.5 + self.r.uniform(.05, .16))
            if self.cmd["status"] in ("done", "error"): return time.time() - t0, self.cmd["status"]
        return 25, "timeout"


def run(name, rounds=6, homes=8, **kw):
    ws, out = [World(k, **kw) for k in range(homes)], []
    def one(w):
        time.sleep(w.r.uniform(0, 1))
        for i in range(1, rounds + 1): out.append(w.user(i))
        w.stop = True
    ts = [threading.Thread(target=one, args=(w,)) for w in ws]
    [t.start() for t in ts]; [t.join() for t in ts]
    x = sorted(a for a, s in out if s == "done")
    return f"{name:34} n={len(out):3} siker={len(x):3}  átlag={st.mean(x):5.1f}  90%={x[int(len(x) * .9)]:5.1f}  leghosszabb={x[-1]:5.1f} mp"


if __name__ == "__main__":
    res = {}
    R = random.Random(1)                               # a régi út: percenkénti indulás, 5 mp keresés, 3 mp várakozás, 5 mp-es kérdezés
    old = sorted(-(-(R.uniform(0, 60) + 5 + 3 + R.uniform(.6, 1.6)) // 5) * 5 + .1 for _ in range(2000))
    print(f"{'régi (percenként; számolt)':34} átlag={st.mean(old):5.1f}  90%={old[1800]:5.1f}  leghosszabb={old[-1]:5.1f} mp")
    jobs = {"új, rendes hálózat": {}, "új, ablak-jelzés nélkül": {"wake": False}, "új, 5% megszakadó kapcsolat": {"drop": .05}, "új, 5% wifi-hiba a termosztátnál": {"wifi": .05}}
    ts = [threading.Thread(target=lambda n=n, k=k: res.__setitem__(n, run(n, **k))) for n, k in jobs.items()]
    [t.start() for t in ts]; [t.join() for t in ts]
    for n in jobs: print(res[n])
