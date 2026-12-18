"""One AE request per process. WAV on stdin, four length-prefixed WAVs on stdout."""
import io
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import soundfile as sf
from stems import STEM_ORDER, separate_audio


def main():
    model = ROOT / ".cache/models/htdemucs_fp16weights.onnx"
    if not model.is_file() or model.stat().st_size != 165612636:
        raise RuntimeError("Missing HTDemucs model in .cache/models")
    audio, rate = sf.read(io.BytesIO(sys.stdin.buffer.read()), dtype="float32", always_2d=True)
    if len(audio) > 181 * rate or audio.shape[1] > 2:
        raise ValueError("Invalid work area audio")
    tracks = separate_audio(audio, rate, model_path=model)
    for name in STEM_ORDER:
        buf = io.BytesIO()
        sf.write(buf, tracks[name], rate, format="WAV", subtype="PCM_16")
        sys.stdout.buffer.write(struct.pack("<I", buf.tell()))
        sys.stdout.buffer.write(buf.getbuffer())


if __name__ == "__main__":
    main()
