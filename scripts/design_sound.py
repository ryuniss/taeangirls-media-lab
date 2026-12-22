"""Render the original mono effects at the video timebase. Run with Python + NumPy."""
import wave
from pathlib import Path
import numpy as np
OUT=Path(__file__).resolve().parents[1]/'public/station/sounds'
OUT.mkdir(parents=True,exist_ok=True)
sr=44100
rng=np.random.default_rng(143)
tau=np.pi*2
def time(d): return np.arange(round(d*sr))/sr
def tone(t,f,drop=0,dec=.03):
    return np.sin(tau*(f*t+drop*dec*(1-np.exp(-t/dec))))
def grain(t,lo,hi):
    f=np.fft.rfftfreq(len(t),1/sr)
    a=np.fft.irfft(np.fft.rfft(rng.normal(size=len(t)))*np.exp(-.5*((f-lo)/hi)**2),n=len(t))
    return a/a.std()
def put(at,x,gain=1):
    i=round(at*sr)
    n=min(len(x),len(y)-i)
    if n>0:y[i:i+n]+=x[:n]*gain
def env(t,a,d): return (1-np.exp(-t/a))*np.exp(-t/d)
def note(at,f,g,d=.14,wood=False):
    t=time(5*d)
    v=tone(t,f,3,.016)+.22*tone(t,2*f+1)*np.exp(-t*9)+.13*tone(t,f*(3.95 if wood else 2.72))*np.exp(-t*22)
    put(at,v*env(t,.003,d),g)
    put(at+.054,v*env(t,.009,d),g*.093)
    put(at+.091,v*env(t,.009,d),g*.052)
def silk(at,d,g,c=2400):
    t=time(d)
    flutter=1+.16*tone(t,19,24)+.11*tone(t,38)
    put(at,(grain(t,c,c*.42)*.65+grain(t,880,335)*.58)*np.sin(np.pi*t/d)**2*flutter,g)
# Separate noise stream preserves the other, already timed effects.
texture=np.random.default_rng(724)
def foot(at,amp,side):
    t=time(.205)
    weight=rng.uniform(.955,1.04)
    contact=grain(t,[335,285,430][k]*weight,156)
    nap=grain(t,[1340,1640,1970][k],680)
    silk(at-.068,.087,0)
    def band(c,w):
        f=np.fft.rfftfreq(len(t),1/sr)
        q=np.fft.irfft(np.fft.rfft(texture.normal(size=len(t)))*np.exp(-.5*((f-c)/w)**2),n=len(t))
        return q/q.std()
    u=texture.uniform
    # Cloth brush before contact, soft sole, toe settling, short room reflections.
    g=amp*[1,.78,.91][k]*[1,.84][side]*u(.89,1.09)
    shoe=[202,157,237][k]*u(.91,1.07)
    body=tone(t,shoe,117,.006)*env(t,.0016,.013)*.48
    x=body+.58*contact*env(t,.0017,u(.012,.019))+.25*nap*env(t,.001,.013)
    x+=.112*band(3460,1360)*env(t,.0008,.010)
    tail=u(.012,.029)
    z=np.maximum(t-tail,0)
    x+=env(z,.003,u(.009,.023))*(.23*band(487,240)+.13*band(2100,850))
    if k==2:x+=.16*tone(z,716*weight,45,.003)*env(z,.001,.009)
    put(at,x,g)
    put(at+.033,x,g*.098)
    put(at+.059,x,g*.046)
    brush=band([1850,2300,1350][k],780)+.29*band(4500,1300)
    dur=u(.06,.105)
    put(at-.77*dur,brush*np.sin(np.pi*np.minimum(t/dur,1))**2,g*u(.064,.14)*[1,1.33,.71][k])
    put(at+.033,band(1510,820)*env(t,.01,.026),g*u(.045,.14))
def reel(at,d,g):
    t=time(d)
    # Two rotors and a felt-damped pawl. Wider intervals at spin-up and coast.
    v=np.sin(np.pi*t/d)**.85
    phase=np.cumsum(3+13*v)/sr
    put(at,v*(.16*grain(t,620,230)+.15*np.sin(tau*phase*9)),g)
    for i,u in enumerate(np.where(np.diff(np.floor(phase))>0)[0]):
        z=time(.045)
        x=grain(z,2750,960)*.52+tone(z,[1180,840,961][i%3])+tone(z,458)*.65
        put(at+t[u],x*env(z,.00055,.006),v[u]*g*(1.5 if i%4 else 2.2))
def motion(name):
    if name in ('inspect','together'):
        for j in range(8):foot(.33+(j+1)*2.71/8-.026,.091*[.47,.63,.66,.61,.84,.72,1.04,.73][j],j%2)
        if k==0:
            t=time(.19)
            put(3.32,tone(t,1070,-570,.04)*env(t,.009,.04),.089)
            silk(3.305,.114,.011,4100)
        elif k==1:silk(2.84,.64,.019,1700)
        else:reel(2.44,1.35 if name=='inspect' else 3.13,.035)
    if name in ('return','together'):
        origin=3.8 if name=='return' else 0
        if origin:
            silk(1.19,.81,.009,1320)
            if k==2:reel(.02,1.7,.018)
        for a,b,n,g in [(6.03,7.57,6,.029),(7.57,10.26,8,.063),(10.26,11.84,6,.018)]:
            for j in range(n):
                foot(a-origin+(j+1)*(b-a)/n-.02,g*(1-.46*j/n),j%2)
            if n==6:silk(a-origin,b-a,[.008,.014,.009][k]*g/.029)
    if name in ('together','greeting'):
        if k==0:
            a=3.86 if name=='together' else .32
            silk(a,.25,.011)
            note(a+.074,659.26,.083,.082,True)
            note(a+.243,880,.072,.125,True)
        if k==1:
            a=3.46 if name=='together' else .68
            silk(a,.69,.018,1740)
            note(a+.36,440,.061,.26)
            note(a+.375,660,.032,.19)
            silk(a+.83,.58,.009,2300)
        if k==2:
            a=4.12 if name=='together' else .41
            silk(a,.27,.01)
            for dt,f in [(0,587.33),(.128,880),(.366,739.99)]:note(a+dt,f,.069,.064,True)
    if name=='success':
        for i,f in enumerate([[587.33,739.99,1174.66],[369.99,440,739.99],[440,587.33,880]][k]):
            note([0,.089,.19][i],f,[.136,.125,.146][i],[.096,.117,.19][i])
        silk(.0,.22,.006,3800)
for k,role in enumerate(('left','center','right')):
    for name,d in dict(greeting=2.3,inspect=3.8,success=1.23,together=12.,**{'return':8.2}).items():
        y=np.zeros(round(d*sr))
        motion(name)
        y[-1102:]*=np.linspace(1,0,1102)
        y*=1.48
        assert np.max(np.abs(y))<.54
        with wave.open(str(OUT/f'{role}-{name}.wav'),'wb') as out:
            out.setparams((1,2,sr,0,'NONE',''))
            out.writeframes(np.round(y*32767).astype('<i2').tobytes())
