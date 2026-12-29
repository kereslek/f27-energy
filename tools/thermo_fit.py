"""A hőmérő-grafikonok (web/js/thermo.js) előrejelzésének illesztése és visszamérése. Csak olvas:
data/heatup.json.enc (Actions > „Felfűtési modell (F27)”) és data/stove_ctl.json.enc (Kályha-szabályzó, naplo mód).
Hőmérőnként és óránként (1-12) egy gerinc-regresszió: a változás a mostani hőfokokból, a trendből, a kályha várható
kW-jából és a kinti előrejelzésből. A hibát úgy méri, hogy minden 4 napos szakaszt a többiből tanult modell jósol.
Futtatás a repó gyökeréből: python tools/thermo_fit.py [ki.json]"""
import json, sys
from datetime import datetime
from pathlib import Path
import numpy as np
sys.path.insert(0, '.')
from f27.crypto import password_from_env, read_encrypted_json

PW = password_from_env(); HUP = read_encrypted_json(Path('data/heatup.json.enc'), PW); LOG = [r for r in read_encrypted_json(Path('data/stove_ctl.json.enc'), PW)['log'] if 'stage' in r]
P = lambda s: datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()
PINKS = ['1', '2', '3', '4', '12', '13']; T0 = P('2026-11-06T00:00:00+00:00'); N = int((P(LOG[-1]['t']) - T0) // 3600); t = T0 + 3600 * np.arange(N + 1)
def temps(p):
    pts = {P(m['hour']) + 1800: m['temp_avg'] for m in HUP['metrics_hourly'] if m['pink'] == p and m['temp_avg'] is not None}
    raw = {} if p in ('12', '13') else {P(r['ts']): r['t'] / 10 for r in HUP['thermo'] if r['pink'] == p and isinstance(r['t'], (int, float))}
    raw.update({P(r['t']): r['t' + p] for r in LOG if r.get('t' + p) is not None})
    a = min(raw); pts = {k: v for k, v in pts.items() if k < a}; pts.update(raw)
    k = np.array(sorted(pts)); v = np.array([pts[x] for x in k], float); i = np.searchsorted(k, t, side='right') - 1
    y = np.where(i >= 0, v[np.maximum(i, 0)], np.nan); y[(i < 0) | (t - k[np.maximum(i, 0)] > 5 * 3600)] = np.nan
    return y
T = {p: temps(p) for p in PINKS}
kw = np.full(N + 1, np.nan)
for m in HUP['metrics_hourly']:
    if m['pink'] == 'X5' and m['kwh'] is not None:
        i = int(round((P(m['hour']) - T0) / 3600))
        if 0 <= i <= N: kw[i] = min(3.2, m['kwh'])
b = {}
for r in LOG:
    if r.get('w') is not None: b.setdefault(int((P(r['t']) - T0) // 3600), []).append(r['w'] / 1000)
for i, v in b.items():
    if 0 <= i <= N and P(LOG[0]['t']) + 8 * 86400 < T0 + i * 3600: kw[i] = np.mean(v)
def wx(f):
    r = [(P(w['ts']), w[f]) for w in HUP['weather_hourly'] if w[f] is not None]; return np.interp(t, *map(np.array, zip(*r)))
TO, SUN = wx('temp'), wx('radiation'); hod = ((t / 3600 + 1) % 24)
EXTRA = {'1': ['12'], '12': ['1'], '2': ['1', '3'], '3': ['2'], '4': ['2', '1'], '13': ['1']}   # szomszédok, amelyek hőt adnak
def X(p, i, h):
    y = T[p]; c = y[i]
    f = [1, c - y[i - 3], c - np.nanmean(y[max(0, i - 24):i + 1]), c - 21, (TO[i + 1:i + h + 1].mean() - c) / 10, SUN[i + 1:i + h + 1].mean() / 100,
         kw[i + 1:i + h + 1].mean(), kw[max(0, i - 5):i + 1].mean()]
    for q in EXTRA[p]: f.append(T[q][i] - c if not np.isnan(T[q][i]) or q != '12' else GAP0)   # a polci hőmérő csak 12.13. óta van
    return f
GAP0 = float(np.nanmean(T['12'] - T['1']))
def data(p, h):
    R = []; Y = []; I = []
    for i in range(24, N - h):
        if np.isnan(T[p][i]) or np.isnan(T[p][i + h]) or np.isnan(T[p][i - 3]): continue
        f = X(p, i, h)
        if np.isnan(f).any(): continue
        R.append(f); Y.append(T[p][i + h] - T[p][i]); I.append(i)
    return np.array(R, float), np.array(Y), np.array(I)
def fit(A, y, l):
    s = A.std(0); s[0] = 1; s[s < 1e-9] = 1; B = A / s; L = np.eye(A.shape[1]) * l * len(y); L[0, 0] = 0
    return np.linalg.solve(B.T @ B + L, B.T @ y) / s
out = {}
for p in PINKS:
    rows = []
    for h in range(1, 13):
        A, y, I = data(p, h); g = I // 96; best = None
        for l in (.003, .03, .1, .3, 1):
            e = np.zeros(len(y))
            for k in np.unique(g):
                te = g == k; tr = (I < I[te].min() - h) | (I > I[te].max() + h); e[te] = y[te] - A[te] @ fit(A[tr], y[tr], l)
            pr = y - e
            for w in (0, .25, .5, .75, 1):          # ahol a tanult rész nem segít, a „változatlan marad” felé húzzuk
                r = y - w * pr
                if best is None or np.abs(r).mean() < best[1] - 1e-4: best = (l, np.abs(r).mean(), r, w)
        l, mae, e, w = best
        rows.append(dict(c=[round(float(x) * w, 5) for x in fit(A, y, l)], q=[round(float(np.quantile(e, q)), 2) for q in (.1, .9)], mae=round(float(mae), 3), naive=round(float(np.abs(y).mean()), 3), n=len(y), l=l, w=w))
    out[p] = rows
    print(p, 'n', rows[2]['n'], ' | '.join(f"{h}ó {rows[h-1]['mae']:.2f} (változatlan: {rows[h-1]['naive']:.2f}) {rows[h-1]['q']} w{rows[h-1]['w']}" for h in (1, 3, 6, 12)))
# a szabályzó saját előrejelzése a nagy szobára: a naplózott fc.now a valósághoz mérve, ahol a kályha nem váltott
Lt = np.array([P(r['t']) for r in LOG]); res = {}
for a, r in enumerate(LOG):
    if not r.get('fc') or r.get('t2') is None: continue
    for h in range(1, 13):
        j = int(np.argmin(np.abs(Lt - Lt[a] - 3600 * h)))
        if abs(Lt[j] - Lt[a] - 3600 * h) > 900 or LOG[j].get('t2') is None or len({x['stage'] for x in LOG[a:j + 1]}) > 1: continue
        res.setdefault(h, []).append(LOG[j]['t2'] - r['fc']['now'][h - 1])
fcq = [[round(float(np.quantile(res[h], q)), 2) for q in (.1, .9)] if len(res.get(h, [])) > 20 else None for h in range(1, 13)]
print('fc', [(h, len(v), round(float(np.abs(v).mean()), 2)) for h, v in res.items()], fcq)
if len(sys.argv) > 1: json.dump({'m': {p: [[r['c'], r['q'], r['mae']] for r in v] for p, v in out.items()}, 'fcq': fcq}, open(sys.argv[1], 'w'), separators=(',', ':'))
