"""A gázkonvektor hőbecslésének (supabase/functions/stove gasPower) kalibrálása a gázmérő fotóiból. Csak olvas:
data/heatup.json.enc (előtte: Actions > „Felfűtési modell (F27)”). Új mérőfotó után futtasd: a mért és a becsült m³
aránya adja az új GAS_KW értéket. python tools/gas_fit.py"""
import json,sys
sys.path.insert(0,'.')
from pathlib import Path
from f27.crypto import read_encrypted_json,password_from_env
from datetime import datetime,timedelta,timezone
import numpy as np
h=read_encrypted_json(Path('data/heatup.json.enc'),password_from_env())
P=lambda s:datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()
T0=P('2026-11-06T00:00:00+00:00');T1=max(P(r['ts']) for r in h['thermo'])//3600*3600
N=int((T1-T0)/3600);t=T0+3600*np.arange(N+1)  # grid at hour marks
def temps(p):
    pts={}
    for m in h['metrics_hourly']:
        if m['pink']==p and m['temp_avg'] is not None: pts[P(m['hour'])+1800]=m['temp_avg']
    raw=sorted((P(r['ts']),r['t']/10) for r in h['thermo'] if r['pink']==p and isinstance(r['t'],(int,float)))
    if raw:
        a=raw[0][0]; pts={k:v for k,v in pts.items() if k<a}; pts.update(dict(raw))
    k=np.array(sorted(pts));v=np.array([pts[x] for x in k])
    y=np.interp(t,k,v); i=np.searchsorted(k,t); gap=np.where((i>0)&(i<len(k)),k[np.minimum(i,len(k)-1)]-k[np.maximum(i-1,0)],1e9)
    y[gap>8*3600]=np.nan
    return y
D={p:temps(p) for p in('1','2','3','4','12')}
def per(p):
    y=np.full(N+1,np.nan)
    for m in h['metrics_hourly']:
        if m['pink']==p and m['kwh'] is not None:
            i=int(round((P(m['hour'])-T0)/3600))
            if 0<=i<=N: y[i]=m['kwh']
    return y
kw=per('X5')   # kWh in hour starting at i
def wx(f):
    k=np.array([P(w['ts']) for w in h['weather_hourly'] if w[f] is not None]);v=np.array([w[f] for w in h['weather_hourly'] if w[f] is not None],float)
    return np.interp(t,k,v)
KW,GAP0,RISE,MAXKW,EFF,MJ=.7,.45,1.0,4.5,.85,34.0     # azonos a gasPower állandóival
T1,G=D['1'],D['12']-D['1']
kwh=np.zeros(N+1)
for i in range(2,N+1):
    g=np.nanmean(G[i-1:i+1]) if not np.isnan(G[i-1:i+1]).all() else np.nan
    kwh[i]=np.nan if np.isnan(g) or np.isnan(T1[i-2:i+1:2]).any() else 0 if g<.6 else min(MAXKW,KW*(g-GAP0)+max(0,RISE*(T1[i]-T1[i-2])/2))
R=[r for r in json.load(open('config/meter_readings.json'))['gas']['readings'] if r.get('time')]
R=[(P(r['date']+'T'+r['time']+':00+01:00'),r['m3']) for r in R]; R.append((T1_:=float(t[-1]),None))
for (a,ma),(b,mb) in zip(R,R[1:]):
    j=(t>a)&(t<=b); m=np.nanmean(kwh[j])*(b-a)/3600/EFF*3.6/MJ
    print(f'{(b-a)/86400:.1f} nap: becsült {m:.1f} m³ ({m/((b-a)/86400):.1f}/nap)', f'mért {mb-ma:.1f} m³, új KW ≈ {KW*(mb-ma)/m:.2f}' if mb else f'a mérő állása most kb. {ma+m:.0f} m³')
