"""Build a self-contained offline comparison page from experiment output."""
import base64, csv, json, sys
from pathlib import Path
import numpy as np
import soundfile as sf

def build(root):
    meta=json.loads((root/'run.json').read_text())
    raw,sr=sf.read(root/'original.wav')
    start=meta['start_sample']/sr
    data={}
    for name in ['A','B','E']:
        with (root/(name+'.csv')).open() as f:
            data[name]=[(int(r['source_sample'])-meta['start_sample'])/sr for r in csv.DictReader(f)]
    # Shared PCM cue for the browser and both standalone E renders.
    t=np.arange(round(.070*sr))/sr
    shape=np.exp(-38*t)*np.minimum(1,t/.0008)*np.clip((.070-t)/.008,0,1)
    cue=shape*(.70*np.sin(2*np.pi*1780*t)+.30*np.sin(2*np.pi*2670*t))
    cue=np.rint(cue/np.max(abs(cue))*.62*32767).astype('<i2')
    ticks=np.zeros(len(raw))
    for e in data['E']:
        i=round(e*sr)
        ticks[i:i+len(cue)]+=cue[:len(ticks)-i]/32768
    mix=raw*.22+ticks[:,None]*.85
    if max(np.max(abs(mix)),np.max(abs(ticks)))>=1:
        raise ValueError("Cue clipping")
    sf.write(root/'E-clear.wav',mix,sr)
    sf.write(root/'E-clicks.wav',ticks*.85,sr)
    peaks=[round(float(np.max(abs(chunk))),3) for chunk in np.array_split(raw,min(len(raw),1400))]
    page=Path(__file__).with_name('listen.html.in').read_text()
    for key,value in [('CUE',cue.tolist()),('START',start),('EVENTS',data),('PEAKS',peaks)]:
        page=page.replace('@'+key+'@',json.dumps(value))
    page=page.replace('@WAV@',base64.b64encode((root/'original.wav').read_bytes()).decode())
    (root/'listen.html').write_text(page)
if __name__=='__main__':
    build(Path(sys.argv[1]))
