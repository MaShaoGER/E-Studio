"""Single-engine CLI evaluator bridging Python audio/scoring with studio/engine.js."""
import argparse
import csv
import json
import subprocess
import tempfile
import time
from pathlib import Path

import numpy as np
import soundfile as sf

from scoring import score_events

ENGINE_PATH = Path(__file__).resolve().parent / "studio" / "engine.js"
STEP_FPS = 400

NODE_RUNNER = r"""
const fs = require('node:fs');
const vm = require('node:vm');

const cfg = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const rawBuf = fs.readFileSync(process.argv[2]);
const totalBytes = rawBuf.byteLength;
const f32 = new Float32Array(totalBytes / 4);
Buffer.from(f32.buffer).set(rawBuf);

const channels = [];
for (let c = 0; c < cfg.channels; c++) {
  channels.push(f32.subarray(c * cfg.samples, (c + 1) * cfg.samples));
}

const sandbox = { postMessage() {} };
vm.runInNewContext(fs.readFileSync(cfg.enginePath, 'utf8'), sandbox);

const step = 400;
const left = Math.round(cfg.selStart * step);
const right = Math.round(cfg.selEnd * step);
const pivot = Math.round(cfg.pivot * step);
const { bands, spec } = sandbox.analyze(channels, cfg.sr);
const mode = sandbox.chooseMode(bands, left, right, cfg.mode);

let peaks;
if (mode === 'band') {
  peaks = sandbox.bandMatch(spec, left, right, pivot, cfg.loHz, cfg.hiHz);
} else if (mode === 'roll') {
  const trans = sandbox.transientEnvelope(channels, cfg.sr);
  peaks = sandbox.rollPeaks(trans, left, right, pivot);
} else {
  peaks = sandbox.match(bands, left, right, pivot, mode);
}

const maxFrame = Math.ceil((cfg.samples / cfg.sr) * step) + 2;
const skip = new Uint8Array(maxFrame);
const gap = Math.round(cfg.gapMs * 0.4);
const events = [];
for (const p of peaks) {
  const sample = Math.round(p.i * cfg.sr / step);
  if (sample >= cfg.samples) continue;
  if (p.v + 1e-6 < cfg.similarity) break;
  if (skip[p.i] || ((mode === 'pulse' || mode === 'band') && p.body < cfg.body)) continue;
  skip.fill(1, Math.max(0, p.i - gap + 1), p.i + gap);
  if (p.body >= cfg.body) {
    events.push({ frame: p.i, sample, t: p.i / step, similarity: p.v, body: p.body });
  }
}
events.sort((a, b) => a.sample - b.sample);
process.stdout.write(JSON.stringify({ mode, events }));
"""


def load_truth_samples(path: Path, sr: int) -> list[int]:
    """Load ground-truth timestamps as integer source samples."""
    text = path.read_text().strip()
    if path.suffix.lower() == ".json" or text.startswith("{") or text.startswith("["):
        obj = json.loads(text)
        items = obj if isinstance(obj, list) else obj.get("events", [])
        file_rate = obj.get("rate", sr) if isinstance(obj, dict) else sr
        samples = []
        for ev in items:
            if isinstance(ev, (int, float)):
                samples.append(round(float(ev) * sr))
            elif "sample" in ev and file_rate == sr:
                samples.append(int(ev["sample"]))
            elif "seconds" in ev:
                samples.append(round(float(ev["seconds"]) * sr))
            elif "source_seconds" in ev:
                samples.append(round(float(ev["source_seconds"]) * sr))
            elif "sample" in ev:
                samples.append(round(int(ev["sample"]) * sr / file_rate))
            elif "sample_44100" in ev:
                samples.append(round(int(ev["sample_44100"]) * sr / 44100))
        return sorted(samples)

    with path.open(newline="") as fh:
        rows = list(csv.DictReader(fh))
    samples = []
    for row in rows:
        kind = row.get("kind")
        if kind is not None and kind != "target":
            continue
        if row.get("source_sample"):
            samples.append(int(row["source_sample"]))
        elif row.get("sample"):
            row_sr = float(row["rate"]) if row.get("rate") else sr
            samples.append(round(int(row["sample"]) * sr / row_sr))
        elif row.get("seconds"):
            samples.append(round(float(row["seconds"]) * sr))
        elif row.get("source_seconds"):
            samples.append(round(float(row["source_seconds"]) * sr))
        elif row.get("sample_44100"):
            samples.append(round(int(row["sample_44100"]) * sr / 44100))
    return sorted(samples)


def run_js_detector(
    audio_data: np.ndarray,
    sr: int,
    *,
    sel_start: float,
    sel_end: float,
    pivot: float,
    mode: str = "auto",
    lo_hz: float = 30.0,
    hi_hz: float = 300.0,
    similarity: float = 0.65,
    body: float = 0.35,
    gap_ms: float = 80.0,
) -> dict:
    """Execute studio/engine.js via Node on stereo/mono float32 audio."""
    if audio_data.ndim == 1:
        audio_data = audio_data[:, None]
    channels_first = np.ascontiguousarray(audio_data.T, dtype=np.float32)

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        cfg_path = tmp_dir / "cfg.json"
        pcm_path = tmp_dir / "pcm.f32"
        cfg = {
            "enginePath": str(ENGINE_PATH),
            "sr": int(sr),
            "channels": int(channels_first.shape[0]),
            "samples": int(channels_first.shape[1]),
            "selStart": float(sel_start),
            "selEnd": float(sel_end),
            "pivot": float(pivot),
            "mode": mode,
            "loHz": float(lo_hz),
            "hiHz": float(hi_hz),
            "similarity": float(similarity),
            "body": float(body),
            "gapMs": float(gap_ms),
        }
        cfg_path.write_text(json.dumps(cfg))
        pcm_path.write_bytes(channels_first.tobytes())
        proc = subprocess.run(
            ["node", "-e", NODE_RUNNER, str(cfg_path), str(pcm_path)],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"Engine failed: {proc.stderr.strip() or proc.stdout.strip()}")
        return json.loads(proc.stdout)


def evaluate_audio(
    source: Path,
    *,
    anchor: float,
    template_start_ms: float = -25.0,
    template_end_ms: float = 105.0,
    start: float = 0.0,
    end: float | None = None,
    mode: str = "auto",
    lo_hz: float = 30.0,
    hi_hz: float = 300.0,
    similarity: float = 0.65,
    body: float = 0.35,
    gap_ms: float = 80.0,
    truth_path: Path | None = None,
    truth_samples: list[int] | None = None,
    include_template: bool = False,
    tolerance_ms: float = 30.0,
) -> dict:
    """Run detection on an audio file (or excerpt) and score against ground truth."""
    source = Path(source)
    t0 = time.perf_counter()
    with sf.SoundFile(source) as af:
        sr = af.samplerate
        left = round(start * sr)
        right = len(af) if end is None else round(end * sr)
        if not 0 <= left < right <= len(af):
            raise ValueError("Invalid audio excerpt range")
        raw = af.read(right, dtype="float32", always_2d=True)[left:]

    clip_anchor = anchor - left / sr
    sel_start = clip_anchor + template_start_ms / 1000.0
    sel_end = clip_anchor + template_end_ms / 1000.0
    if not (0 <= sel_start <= clip_anchor < sel_end <= len(raw) / sr):
        raise ValueError("Template selection lies outside the analyzed audio excerpt")

    result = run_js_detector(
        raw,
        sr,
        sel_start=sel_start,
        sel_end=sel_end,
        pivot=clip_anchor,
        mode=mode,
        lo_hz=lo_hz,
        hi_hz=hi_hz,
        similarity=similarity,
        body=body,
        gap_ms=gap_ms,
    )

    events = [
        {
            "sample": left + ev["sample"],
            "seconds": (left + ev["sample"]) / sr,
            "clip_seconds": ev["sample"] / sr,
            "similarity": ev["similarity"],
            "body": ev["body"],
        }
        for ev in result["events"]
    ]
    pred_samples = [ev["sample"] for ev in events]

    metrics = None
    ref = truth_samples if truth_samples is not None else (
        load_truth_samples(truth_path, sr) if truth_path is not None else None
    )
    if ref is not None:
        ref_in_range = [s for s in ref if left <= s < right]
        tpl_lo = left + round(sel_start * sr)
        tpl_hi = left + round(sel_end * sr)
        if not include_template:
            ref_eval = [s for s in ref_in_range if s < tpl_lo or s >= tpl_hi]
            pred_eval = [s for s in pred_samples if s < tpl_lo or s >= tpl_hi]
            duration_eval = (right - left) - max(0, tpl_hi - tpl_lo)
        else:
            ref_eval = ref_in_range
            pred_eval = pred_samples
            duration_eval = right - left
        metrics = score_events(ref_eval, pred_eval, sr, duration_samples=duration_eval, tolerance_ms=tolerance_ms)
        metrics.pop("matches", None)
        metrics["reference_count"] = len(ref_eval)
        metrics["predicted_count"] = len(pred_eval)

    return {
        "source": source.name,
        "sample_rate": sr,
        "start_sample": left,
        "end_sample": right,
        "mode": result["mode"],
        "band_hz": [lo_hz, hi_hz] if mode == "band" else None,
        "count": len(events),
        "elapsed_s": round(time.perf_counter() - t0, 4),
        "events": events,
        "metrics": metrics,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--anchor", type=float, required=True, help="Anchor in source seconds")
    parser.add_argument("--template-start-ms", type=float, default=-25.0)
    parser.add_argument("--template-end-ms", type=float, default=105.0)
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--end", type=float, default=None)
    parser.add_argument("--mode", choices=["auto", "band", "pulse", "kick", "roll"], default="auto")
    parser.add_argument("--lo-hz", type=float, default=30.0)
    parser.add_argument("--hi-hz", type=float, default=300.0)
    parser.add_argument("--similarity", type=float, default=0.65)
    parser.add_argument("--body", type=float, default=0.35)
    parser.add_argument("--gap-ms", type=float, default=80.0)
    parser.add_argument("--truth", type=Path, help="Ground-truth CSV or JSON")
    parser.add_argument("--include-template", action="store_true")
    parser.add_argument("--out", type=Path, help="Optional directory to write E.csv and report.json")
    args = parser.parse_args()

    res = evaluate_audio(
        args.source,
        anchor=args.anchor,
        template_start_ms=args.template_start_ms,
        template_end_ms=args.template_end_ms,
        start=args.start,
        end=args.end,
        mode=args.mode,
        lo_hz=args.lo_hz,
        hi_hz=args.hi_hz,
        similarity=args.similarity,
        body=args.body,
        gap_ms=args.gap_ms,
        truth_path=args.truth,
        include_template=args.include_template,
    )
    if args.out is not None:
        args.out.mkdir(parents=True, exist_ok=True)
        with (args.out / "E.csv").open("w", newline="") as fh:
            w = csv.writer(fh, lineterminator="\n")
            w.writerow(["sample", "rate", "seconds", "clip_seconds", "similarity"])
            for ev in res["events"]:
                w.writerow([ev["sample"], res["sample_rate"], f"{ev['seconds']:.9f}", f"{ev['clip_seconds']:.9f}", f"{ev['similarity']:.5f}"])
        summary = {k: v for k, v in res.items() if k != "events"}
        (args.out / "report.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps({k: v for k, v in res.items() if k != "events"}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
