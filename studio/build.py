"""Build a self-contained local tool with the supplied track included."""
from pathlib import Path
import base64, json
import soundfile as sf
here=Path(__file__).resolve().parent
song=here.parent/'EmoCosine,mami - Star Ride (feat. mami).mp3'
html=(here/'index.in').read_text()
for key,name in [('ENGINE','engine.js'),('PREVIEW','preview.js'),('APP','app.js'),('CLIP','clip.js'),('WAVE','wave.js'),('RENDER','render.js'),('NAV','nav.js')]:
    html=html.replace('@'+key+'@',(here/name).read_text())
# Different MP3 decoders trim encoder padding differently. Align only this recording.
with sf.SoundFile(song) as src:
    calibration=dict(samples=len(src),size=song.stat().st_size,
                     ref=src.read(44100+1024,dtype='float32')[-1024:,0].round(5).tolist())
html=html.replace('@CALIBRATION@',json.dumps(calibration))
html=html.replace('@SONG@' ,base64.b64encode(song.read_bytes()).decode())
(here.parent/'E-Studio.html').write_text(html)
