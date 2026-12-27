"""O2B: az előre számoló, tanuló tizedes szabályzás próbája (a valódi Fine és Model osztály) sokféle, a kiindulástól eltérő házon.
A régi (csak a mért határra lépő) szabállyal vetjük össze. A ház: két egymás utáni késés, hűlés a kinti hőfok szerint, délutáni nap,
esti főzés, tizedre kerekített, zajos mérés.   python tools/heat_predict_sim.py [házak száma]   (kb. fél perc, 4 magon)"""
import importlib.util
import math
import random
import sys
from multiprocessing import Pool
from pathlib import Path

spec = importlib.util.spec_from_file_location("t", Path(__file__).resolve().parents[1] / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
DT, DAYS = 30, 3


def house(seed):
    r = random.Random(seed)
    return dict(g=r.uniform(.9, 3.2), c=r.uniform(.1, .32), t1=r.uniform(600, 3300), t2=r.uniform(60, 600), dif=r.choice([.1, .2, .5]),
                sun=r.uniform(0, .25), cook=r.uniform(0, .5), seed=seed)


def sim(h, smart, goal=21.5):
    r = random.Random(h["seed"] + 1)
    room, a, b, heat, sp, x, starts, sets, last, runs = goal + .05, 0.0, 0.0, False, goal, [], [0] * DAYS, 0, 0, []
    m = T.Model() if smart else None
    f, now = T.Fine(None, m), 1e6
    read = lambda: {"room_c": round(room + r.gauss(0, .012), 1), "set_c": sp, "heat": heat, "power": True, "auto": False}
    sp = f.start(goal, read(), now)
    for i in range(int(DAYS * 86400 / DT)):
        p = read()
        if m:
            m.add(p["room_c"], p["heat"], now)
        n = f.decide(p, now)
        assert f.goal == goal
        if n is not None:
            assert T.is_half(n) and abs(n - goal) <= 1
            sp = n; sets += 1
        on = p["room_c"] <= sp - h["dif"] if not heat else p["room_c"] < sp + h["dif"]
        day, hod = i * DT // 86400, i * DT / 3600 % 24
        if on != heat:
            if heat: runs.append((now - last) / 60)
            starts[day] += on; last = now
        heat = on
        a += (heat - a) * DT / h["t1"]; b += (a - b) * DT / h["t2"]
        q = h["g"] * b - h["c"] * (1 + .25 * math.cos((hod - 5) / 24 * 6.283))
        q += h["sun"] * (11 < hod < 14) + h["cook"] * (18.5 < hod < 19.2)
        room += q * DT / 3600
        x.append((day, room - goal))
        now += DT
    out = []
    for d in range(DAYS):
        e = [v for k, v in x if k == d]
        out.append((sum(abs(v) <= .1 for v in e) / len(e), sum(abs(v) <= .15 for v in e) / len(e), max(e), min(e), starts[d]))
    return out, (min(runs) if runs else 0), (m.g, m.c, m.tau, m.dead) if m else None


def one(seed):
    h = house(seed)
    return h, sim(h, False), sim(h, True)


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 24
    with Pool(4) as pool:
        R = pool.map(one, range(n))
    for name, k in (("régi", 1), ("előre számoló", 2)):
        for d in range(DAYS):
            v = [r[k][0][d] for r in R]
            print(f"{name:14s} {d + 1}. nap: ±0,1-en belül {sum(a[0] for a in v) / n:4.0%} (legrosszabb ház {min(a[0] for a in v):4.0%}), ±0,15-ön belül {sum(a[1] for a in v) / n:4.0%}, "
                  f"legmelegebb +{sum(a[2] for a in v) / n:.2f}, leghidegebb {sum(a[3] for a in v) / n:.2f}, indulás/nap {sum(a[4] for a in v) / n:.0f} (max {max(a[4] for a in v)})")
    print("legrövidebb fűtés perc:", round(min(r[2][1] for r in R), 1))
    if "-v" in sys.argv:
        for h, _, s in R:
            print({k: round(v, 2) for k, v in h.items()}, [tuple(round(z, 2) for z in q) for q in s[0]], s[2])
