"""A nagy szoba hőmérleg-modelljének illesztése és visszamérése (f27/stove_ctl.py FM, supabase/functions/stove FM).
Csak olvas: data/heatup.json.enc (előtte: Actions > „Felfűtési modell (F27)”). Kell: numpy, scipy, F27_DATA_PASSWORD.
Futtatás a repó gyökeréből: python tools/stove_fit.py   Kiírja az együtthatókat és a hibát úgy, hogy minden hetet
a többi hétből tanult modell jósol meg."""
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
To=wx('temp');sun=wx('radiation');wind=wx('wind')
win=np.zeros(N+1)
for p in('9','10','8'):
    ev=sorted((P(r['ts']),r['open']) for r in h['windows'] if r['pink']==p)
    o=None
    for ts,op in ev:
        if op and o is None:o=ts
        elif not op and o is not None:
            for i in range(max(0,int((o-T0)//3600)),min(N,int((ts-T0)//3600))+1):
                s=T0+3600*i; win[i]+=max(0,min(ts,s+3600)-max(o,s))/3600*(1 if p!='8' else .3)
            o=None
def known(p):
    pts={}
    for m in h['metrics_hourly']:
        if m['pink']==p and m['temp_avg'] is not None: pts[P(m['hour'])+3600]=m['temp_avg']
    raw=sorted((P(r['ts']),r['t']/10) for r in h['thermo'] if r['pink']==p and isinstance(r['t'],(int,float)))
    if raw:
        a=raw[0][0]; pts={k:v for k,v in pts.items() if k<a}; pts.update(dict(raw))
    k=np.array(sorted(pts));v=np.array([pts[x] for x in k]);i=np.searchsorted(k,t,side='right')-1
    return np.where(i>=0,v[np.maximum(i,0)],np.nan)
K={p:known(p) for p in('1','2','3')}
from scipy.optimize import least_squares
kw[kw>3.3]=1.0
p=kw.copy()
for i in range(len(p)):
    if np.isnan(p[i]): p[i]=p[i-1] if i else 0
T2=D['2'];ok=~np.isnan(T2)&~np.isnan(D['1'])&~np.isnan(D['3'])
f=lambda x:np.interp(np.arange(N+1),np.where(~np.isnan(x))[0],x[~np.isnan(x)])
Y=f(T2);A2,A1,A3=f(K['2']),f(K['1']),f(K['3'])
H=12
st=np.array([i for i in range(30,N-H) if ok[i-3:i+H+1].all()])
Yt=np.array([Y[st+h] for h in range(1,H+1)])
def rep(name,e): print(f"{name:18}",' '.join(f"{h}h MAE {np.nanmean(abs(e[h-1])):.2f} bias {np.nanmean(e[h-1]):+.2f} p90 {np.nanquantile(abs(e[h-1]),.9):.2f} |" for h in(1,3,6,10)))
from concurrent.futures import ProcessPoolExecutor
# egyszerűsített: fal = állandó hőfokú tároló (Tw a c0-ba olvad): dy = kS(s-y)+k12(a1-y)+kO(o-y)+g*sunlag+ kv*(o-y)*wind - kwi*win + c - cy*(y-20)
nm=['kS','cS','loss','t3w','k12','kO','g','kv','kwi','c','cy','mix','rr','r1']
X0=np.array([.1,.8,.12,.1,.1,.012,.1,.0002,.1,-.05,.05,.95,.95,.3])
LB=[0,0,.02,0,0,0,0,0,0,-.4,0,0,0,0];UB=[.4,5,.5,1,.4,.05,1,.003,3,.4,.4,1.1,.98,.95]
def lagsun(L): return np.array([sun[max(0,i-L):i+1].mean() for i in range(N+1)])/1000
def Sx(x):
    S=np.zeros(N+1);S[0]=A2[0]+3
    for i in range(N): S[i+1]=S[i]+x[1]*p[i]-x[2]*(S[i]-A2[i])
    return S
def fl(x,s,a1,o,su,wd,wn,y): return x[0]*(s-y)+x[4]*(a1-y)+(x[5]+x[7]*wd)*(o-y)+x[6]*su-x[8]*wn+x[9]-x[10]*(y-20)
def go(x,S,i,su,P=None,H=H):
    st0=lambda j:(1-x[3])*S[j]+x[3]*(A2[j]+(A3[j]-A2[j])*2)
    sl=np.clip((A2[i]-A2[i-3])/3,-.6,.8)
    md=np.mean([fl(x,st0(i-j),A1[i-j],To[i-j],su[i-j],wind[i-j],win[i-j],A2[i-j]) for j in(1,2,3)],0)
    r=x[11]*np.clip(sl-md,-.4,.4);s=st0(i);y=A2[i].copy();a1=A1[i].copy();d=np.clip((A1[i]-A1[i-3])/3,-.5,.8);out=[]
    for h in range(H):
        pw=p[i+h] if P is None else P[h]
        y2=y+fl(x,s,a1,To[i+h],su[i+h],wind[i+h],win[i+h],y)+r*x[12]**h
        s=s+x[1]*pw-x[2]*(s-y);a1=a1+d*x[13]**(h+1);y=y2;out.append(y)
    return np.array(out)
def R(x,idx,su,fz):
    x=np.where(fz,0,x);o=go(x,Sx(x),idx,su)
    r=np.concatenate([(o[h-1]-Y[idx+h])/(.2+.05*h) for h in(1,2,3,4,5,6,8,10,12)])
    return np.concatenate([r,(x-X0)/np.maximum(abs(X0),.05)*.3*(~fz)])
def job(a):
    idx,L,fz=a;fz=np.array([n in fz for n in nm]);su=lagsun(L)
    x=least_squares(R,X0,bounds=(LB,UB),args=(idx,su,fz),loss='soft_l1',max_nfev=30).x
    return np.where(fz,0,x)
if __name__=='__main__':
    week=st//168;ws=np.unique(week);su=lagsun(1);z=('t3w','g','kv');off=(p[st]<.2)&(p[st+1]<.2)&(p[st+2]<.2)
    with ProcessPoolExecutor(4) as ex: xs=list(ex.map(job,[(st[week!=w],1,z) for w in ws]+[(st,1,z)]))
    E=np.zeros((H,len(st)))
    for w,x in zip(ws,xs): E[:,week==w]=go(x,Sx(x),st[week==w],su)-Yt[:,week==w]
    print({n:round(float(v),4) for n,v in zip(nm,xs[-1])},len(st),'óra');rep('mind',E);rep('kályha KI',E[:,off])
