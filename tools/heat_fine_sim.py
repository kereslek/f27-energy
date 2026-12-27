"""O2B tizedes szabályzás próbája: a valódi Fine osztály (kali/termosztat.py) egy egyszerű házmodellen, 3 szimulált nap.
Összeveti a termosztát saját, fél fokos szabályzásával.   python tools/heat_fine_sim.py   (pár mp)"""
import importlib.util
import random
from pathlib import Path

spec = importlib.util.spec_from_file_location("t", Path(__file__).resolve().parents[1] / "kali/termosztat.py")
T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
DT, LOSS, GAIN = 30, 0.012, 0.75        # mp; a szoba °C/óra vesztesége fokonként; radiátor teljes hőnél °C/óra


def sim(target, dif, out=4.0, fine=True, days=3, seed=1):
    r, room, rad, heat = random.Random(seed), target, .3, False
    f, sp, now, on, starts, x, sets, runs, last = T.Fine(), target, 0, 0, 0, [], 0, [], 0
    read = lambda: {"room_c": round(room + r.uniform(-.03, .03), 1), "set_c": sp, "heat": heat, "power": True, "auto": False}
    if fine:
        sp = f.start(target, read(), now)
    while now < (days + .5) * 86400:
        p = read()
        if fine:
            n = f.decide(p, now)
            assert f.goal == target
            if n is not None:
                assert T.is_half(n) and abs(n - target) <= 1; sp = n; sets += 1
        h = p["room_c"] <= sp - dif if not heat else p["room_c"] < sp + dif   # a termosztát saját hiszterézise
        if h != heat:
            if now > 43200:
                runs.append((now - last) / 60); starts += h
            last = now
        heat = h
        rad += (heat - rad) * DT / 1500                                       # a radiátor kb. 25 perc alatt melegszik, hűl
        room += (GAIN * rad - LOSS * (room - out - 3 * __import__("math").sin(now / 13750))) * DT / 3600
        if now > 43200:
            on += heat * DT; x.append(room)
        now += DT
    m = sum(x) / len(x)
    return dict(atlag=round(m, 2), min=round(min(x), 2), max=round(max(x), 2), futes_ora_nap=round(on / 3600 / days, 2), inditas_nap=round(starts / days, 1),
                legrovidebb_szakasz_perc=round(min(runs)) if runs else None, allitas_nap=round(sets / (days + .5), 1))


if __name__ == "__main__":
    for dif in (.1, .2, .5, 1.0):
        print(f"a termosztát saját érzékenysége ±{dif}")
        print("   fél fok  21,5:", sim(21.5, dif, fine=False))
        for g in (21.6, 21.7, 21.8):
            print(f"   tizedes  {g}:".replace(".", ","), sim(g, dif))
