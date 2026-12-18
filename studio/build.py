"""Build self-contained E Studio HTML tools (with optional blank distribution build)."""
import argparse
import base64
import json
from pathlib import Path
import soundfile as sf


def render_html(here: Path, song_path: Path | None) -> str:
    html = (here / 'index.in').read_text()
    for key, name in [
        ('ENGINE', 'engine.js'),
        ('PREVIEW', 'preview.js'),
        ('APP', 'app.js'),
        ('CLIP', 'clip.js'),
        ('WAVE', 'wave.js'),
        ('RENDER', 'render.js'),
        ('EDITOR', 'editor.js'),
        ('NAV', 'nav.js'),
    ]:
        html = html.replace('@' + key + '@', (here / name).read_text())

    if song_path is not None and song_path.is_file():
        # Different MP3 decoders trim encoder padding differently. Align only this recording.
        with sf.SoundFile(song_path) as src:
            calibration = dict(
                samples=len(src),
                size=song_path.stat().st_size,
                ref=src.read(44100 + 1024, dtype='float32')[-1024:, 0].round(5).tolist(),
            )
        html = html.replace('@CALIBRATION@', json.dumps(calibration))
        html = html.replace('@SONG@', base64.b64encode(song_path.read_bytes()).decode())
    else:
        html = html.replace('@CALIBRATION@', 'null')
        html = html.replace('@SONG@', '')
    return html


def main():
    here = Path(__file__).resolve().parent
    root = here.parent
    default_song = root / 'EmoCosine,mami - Star Ride (feat. mami).mp3'

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--blank', action='store_true', help='Build only the clean HTML without embedded audio')
    parser.add_argument('--out', type=Path, help='Output HTML path (defaults to E-Studio-blank.html with --blank)')
    args = parser.parse_args()

    if args.blank:
        out = args.out or (root / 'E-Studio-blank.html')
        out.write_text(render_html(here, None))
        print(f'Built blank studio: {out}')
        return

    blank_out = root / 'E-Studio-blank.html'
    blank_out.write_text(render_html(here, None))
    print(f'Built blank studio: {blank_out}')

    demo_out = args.out or (root / 'E-Studio.html')
    if default_song.is_file():
        demo_out.write_text(render_html(here, default_song))
        print(f'Built demo studio: {demo_out}')
    else:
        demo_out.write_text(blank_out.read_text())
        print(f'Demo audio missing; wrote clean build to {demo_out}')


if __name__ == '__main__':
    main()
