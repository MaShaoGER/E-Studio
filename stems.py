"""Local zero-PyTorch ONNX HTDemucs 4-stem separation (drums, bass, other, vocals)."""
from __future__ import annotations

import argparse
from math import gcd
from pathlib import Path
import time
import urllib.request

import numpy as np
import onnxruntime as ort
from scipy import signal
import soundfile as sf

MODEL_URL = "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx"
MODEL_DIR = Path.home() / ".cache" / "e-studio" / "models"
MODEL_PATH = MODEL_DIR / "htdemucs_fp16weights.onnx"

STEM_ORDER = ("drums", "bass", "other", "vocals")
MODEL_RATE = 44100
SEGMENT_SAMPLES = int(7.8 * MODEL_RATE)  # 343980

_SESSION_CACHE: dict[tuple[str, ...], ort.InferenceSession] = {}


def model_ready() -> bool:
    return MODEL_PATH.is_file() and MODEL_PATH.stat().st_size > 50_000_000


def ensure_model(path: Path = MODEL_PATH) -> Path:
    if path.is_file() and path.stat().st_size > 50_000_000:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(".onnx.part")
    req = urllib.request.Request(MODEL_URL, headers={"User-Agent": "E-Studio/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp, part.open("wb") as out:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out.write(chunk)
    part.replace(path)
    return path


def _make_window(n: int, overlap: int) -> np.ndarray:
    w = np.ones(n, dtype=np.float32)
    fade = np.linspace(0.0, 1.0, overlap, dtype=np.float32)
    w[:overlap] = fade
    w[-overlap:] = fade[::-1]
    return w


def _get_session(model_path: Path, providers: list[str]) -> ort.InferenceSession:
    key = tuple(providers)
    if key in _SESSION_CACHE:
        return _SESSION_CACHE[key]
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(str(model_path), sess_options=opts, providers=providers)
    _SESSION_CACHE[key] = sess
    return sess


def separate_audio(
    audio_data: np.ndarray,
    sr: int,
    *,
    providers: list[str] | None = None,
    model_path: Path = MODEL_PATH,
) -> dict[str, np.ndarray]:
    """Separate audio (samples, ch) or (samples,) into 4 stereo stems matching sr and length."""
    ensure_model(model_path)
    if audio_data.ndim == 1:
        stereo = np.stack([audio_data, audio_data], axis=0)
    elif audio_data.shape[1] == 1:
        stereo = np.repeat(audio_data.T, 2, axis=0)
    else:
        stereo = audio_data[:, :2].T
    stereo = np.ascontiguousarray(stereo, dtype=np.float32)
    orig_len = stereo.shape[1]

    if sr != MODEL_RATE:
        g = gcd(MODEL_RATE, sr)
        mix = signal.resample_poly(stereo, MODEL_RATE // g, sr // g, axis=1).astype(np.float32)
    else:
        mix = stereo

    # Default to CPUExecutionProvider unless CoreML is explicitly requested, or probe safely.
    chosen = providers or ["CPUExecutionProvider"]
    sess = _get_session(model_path, chosen)

    total = mix.shape[1]
    overlap = SEGMENT_SAMPLES // 4
    stride = SEGMENT_SAMPLES - overlap
    n_chunks = max(1, (total + stride - 1) // stride)
    window = _make_window(SEGMENT_SAMPLES, overlap)
    out = np.zeros((len(STEM_ORDER), 2, total), dtype=np.float32)
    weight = np.zeros(total, dtype=np.float32)

    for i in range(n_chunks):
        start = i * stride
        end = min(start + SEGMENT_SAMPLES, total)
        chunk = mix[:, start:end]
        if chunk.shape[1] < SEGMENT_SAMPLES:
            chunk = np.pad(chunk, ((0, 0), (0, SEGMENT_SAMPLES - chunk.shape[1])), mode="constant")
        x = chunk[np.newaxis, ...]
        stems = sess.run(["stems"], {"mix": x})[0][0]
        clen = end - start
        w = window[:clen]
        out[:, :, start:end] += stems[:, :, :clen] * w
        weight[start:end] += w

    out /= np.maximum(weight, 1e-8)

    result: dict[str, np.ndarray] = {}
    for idx, name in enumerate(STEM_ORDER):
        stem = out[idx]
        if sr != MODEL_RATE:
            g = gcd(sr, MODEL_RATE)
            stem = signal.resample_poly(stem, sr // g, MODEL_RATE // g, axis=1).astype(np.float32)
        if stem.shape[1] < orig_len:
            stem = np.pad(stem, ((0, 0), (0, orig_len - stem.shape[1])))
        elif stem.shape[1] > orig_len:
            stem = stem[:, :orig_len]
        result[name] = np.ascontiguousarray(stem.T, dtype=np.float32)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("out_dir", type=Path)
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--end", type=float, default=None)
    parser.add_argument("--provider", choices=["cpu", "coreml"], default="cpu")
    args = parser.parse_args()

    t0 = time.perf_counter()
    with sf.SoundFile(args.source) as af:
        sr = af.samplerate
        left = round(args.start * sr)
        right = len(af) if args.end is None else round(args.end * sr)
        raw = af.read(right, dtype="float32", always_2d=True)[left:]

    providers = (
        ["CoreMLExecutionProvider", "CPUExecutionProvider"]
        if args.provider == "coreml"
        else ["CPUExecutionProvider"]
    )
    stems = separate_audio(raw, sr, providers=providers)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for name, data in stems.items():
        sf.write(args.out_dir / f"{name}.wav", data, sr, subtype="PCM_16")
    print(f"Separated {len(raw)/sr:.2f}s @ {sr} Hz in {time.perf_counter() - t0:.2f}s -> {args.out_dir}")


if __name__ == "__main__":
    main()
