"""Local single-excerpt onset experiment. Times refer to decoded PCM."""
from pathlib import Path
import argparse, csv, hashlib, json, time
import numpy as np
import scipy
from scipy import signal as sig
from scipy.ndimage import median_filter
import soundfile as sf

def spectrum(x, sr, window, hop):
    n = round(window * sr)
    step = round(hop * sr)
    f, t, z = sig.stft(x, sr, nperseg=n, noverlap=n-step,
                       nfft=1 << (2*n-1).bit_length())
    return f, t, np.abs(z)

def flux(x, sr):
    # Antigravity proposal: local flux threshold and a sub-energy gate.
    f,t,m = spectrum(x, sr, .032, .008)
    lm = np.log1p(15*m[(f>=45)&(f<=250)])
    d = np.maximum(0,np.diff(lm,axis=1,prepend=lm[:,:1])).mean(0)
    dt = t[1]
    base = median_filter(d, size=int(.35/dt)|1)
    th = np.maximum(base+2.2*np.median(abs(d-base)), .12*d.max())
    peaks = sig.find_peaks(d,height=th,distance=round(.055/dt),prominence=.06*d.max())[0]
    sub = np.sum(m[(f>=35)&(f<=120)]**2,axis=0)
    total = np.sum(m**2,axis=0)+1e-12
    floor = .05*np.percentile(sub,95)
    keep = []
    for i in peaks:
        post = sub[i:i+3].max()
        if post>max(floor,1.15*sub[max(0,i-2):i].mean()) and sub[i]/total[i]>.22:
            keep.append(i)
    return t[keep]

def detect(x,sr,anchor):
    x = x/(np.max(np.abs(x))+1e-9)
    low = sig.resample_poly(x,4000,sr)
    f,t,m = spectrum(low,4000,.045,.0025)
    def band(lo,hi):
        v = np.linalg.norm(m[(f>=lo)&(f<hi)],axis=0)
        return np.minimum(v/(np.percentile(v,99)+1e-9),1.3)
    env=band(30,100)
    a = sig.find_peaks(env,height=.55,prominence=.25,distance=32)[0]
    # Compare the time course of several bands, not waveform phase.
    features=np.stack([band(30,85),band(85,170),band(170,300)],axis=1)
    before,after=10,42
    k=round(anchor/t[1])
    if k<before or k+after>len(t):
        raise ValueError("Example needs 25 ms before and 105 ms after its anchor")
    windows=np.lib.stride_tricks.sliding_window_view(features,before+after,axis=0)
    w=windows-windows.mean(axis=2,keepdims=True)
    template=w[k-before]
    score=(w*template).sum((1,2))/(np.linalg.norm(w,axis=(1,2))*np.linalg.norm(template)+1e-9)
    score=np.pad(score,(before,after-1))
    peaks=sig.find_peaks(score,height=.65,distance=32)[0]
    # Quiet tails can have high correlation. Require a strong 85-170 Hz body.
    body=np.array([features[i+5:i+21,1].max() for i in peaks])
    peaks=peaks[body>=.35]
    return {'A':t[a],'B':flux(x,sr),'E':t[peaks]}, (t,features,score)

def clicks(samples,n,sr):
    y=np.zeros(n)
    t=np.arange(round(sr*.036))/sr
    tone=np.sin(2*np.pi*1550*t)*np.exp(-t*85)
    for i in samples:
        if 0<=i<n:
            y[i:i+len(tone)]+=tone[:n-i]
    return y

def run():
    p=argparse.ArgumentParser()
    p.add_argument('source',type=Path)
    p.add_argument('--start',type=float,default=92.1)
    p.add_argument('--end',type=float,default=112.1)
    p.add_argument('--anchor',type=float,default=92.270)
    p.add_argument('--out',type=Path,default=Path('results/star-ride'))
    args=p.parse_args()
    begin=time.perf_counter()
    with sf.SoundFile(args.source) as audio:
        sr=audio.samplerate
        left,right=round(args.start*sr),round(args.end*sr)
        if not 0<=left<right<=len(audio): raise ValueError('Invalid excerpt')
        # Read from the beginning to avoid imprecise MP3 seeks.
        raw=audio.read(right,dtype='float32',always_2d=True)[left:]
    out=args.out
    out.mkdir(exist_ok=True,parents=True)
    events,curves=detect(raw.mean(1),sr,args.anchor-left/sr)
    gain=.61/max(1,np.max(abs(raw)))
    sf.write(out/'original.wav',raw*gain,sr)
    counts={}
    for name,ts in events.items():
        samples=np.rint(ts*sr).astype(int)
        samples=samples[(samples>=0)&(samples<len(raw))]
        counts[name]=len(samples)
        tick=clicks(samples,len(raw),sr)
        mix=raw*gain+.34*tick[:,None]
        assert np.max(abs(mix))<1
        sf.write(out/(name+'.wav'),mix,sr)
        with (out/(name+'.csv')).open('w',newline='') as fh:
            writer=csv.writer(fh)
            writer.writerow(['source_sample','source_seconds','clip_seconds','interval_ms'])
            for i,j in enumerate(samples):
                writer.writerow([j+left,round((j+left)/sr,6),round(j/sr,6),
                                 round((j-samples[i-1])*1000/sr,2) if i else ''])
        print(name,len(samples),np.round(samples/sr+left/sr,4))
    t,features,score=curves
    np.savez_compressed(out/'analysis.npz',time=t+left/sr,bands=features,score=score)
    meta=dict(sr=sr,start_sample=left,end_sample=left+len(raw),anchor=args.anchor,
              sha256=hashlib.sha256(args.source.read_bytes()).hexdigest(),counts=counts,
              numpy=np.__version__,scipy=scipy.__version__,soundfile=sf.__version__,
              elapsed_s=time.perf_counter()-begin)
    (out/'run.json').write_text(json.dumps(meta,indent=2)+'\n')
if __name__=='__main__':
    run()
