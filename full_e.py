"""Run the E template detector and render sample-aligned review cues."""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy import signal
import soundfile as sf

from scoring import match_events

ANALYSIS_RATE = 4000
WINDOW = 180
HOP = 10
FRAME_SECONDS = HOP / ANALYSIS_RATE
FFT_SIZE = 512
BANDS = ((30, 85), (85, 170), (170, 300))
MIN_PEAK_DISTANCE = 32
BODY_START = 5
BODY_STOP = 21
AUDIO_BLOCK = 65536


def read_mono(source):
    with sf.SoundFile(source) as audio:
        sr = audio.samplerate
        mono = np.empty(len(audio), dtype=np.float32)
        peak = 0.0
        offset = 0
        for block in audio.blocks(blocksize=AUDIO_BLOCK, dtype="float32", always_2d=True):
            end = offset + len(block)
            mono[offset:end] = block.mean(axis=1)
            peak = max(peak, float(np.max(np.abs(block))))
            offset = end
        if offset != len(mono) or not offset:
            raise ValueError("Could not decode the source audio to its declared length")
    return mono, sr, peak


def band_features(mono, sr, block_frames=2048):
    mono = mono / (np.max(np.abs(mono)) + 1e-9)
    low = signal.resample_poly(mono, ANALYSIS_RATE, sr)
    # Match scipy.signal.stft's zero extension and final padding once for
    # the track. Neighboring batches share the necessary input samples.
    tail = (-len(low)) % HOP
    padded = np.pad(low, (WINDOW // 2, WINDOW // 2 + tail))
    frame_count = (len(padded) - WINDOW) // HOP + 1
    frequencies = np.fft.rfftfreq(FFT_SIZE, 1 / ANALYSIS_RATE)
    bins = [(frequencies >= lo) & (frequencies < hi) for lo, hi in BANDS]
    features = np.empty((frame_count, len(BANDS)), dtype=np.float32)

    for start in range(0, frame_count, block_frames):
        stop = min(start + block_frames, frame_count)
        _, _, spectrum = signal.stft(
            padded[start * HOP:(stop - 1) * HOP + WINDOW],
            fs=ANALYSIS_RATE,
            nperseg=WINDOW,
            noverlap=WINDOW - HOP,
            nfft=FFT_SIZE,
            boundary=None,
            padded=False,
        )
        for band, mask in enumerate(bins):
            features[start:stop, band] = np.linalg.norm(np.abs(spectrum[mask]), axis=0)

    percentiles = np.percentile(features, 99, axis=0)
    return np.minimum(features / (percentiles + 1e-9), 1.3), percentiles


def template_scores(features, anchor_frame, start_frame, end_frame):
    """Correlate centered feature windows while retaining only 1-D work arrays."""
    width = end_frame - start_frame
    start = anchor_frame + start_frame
    if start < 0 or start + width > len(features):
        raise ValueError("The template extends beyond the recorded audio")

    template = features[start:start + width].astype(np.float64)
    template -= template.mean(axis=0)
    numerator = np.zeros(len(features) - width + 1)
    variance = np.zeros_like(numerator)
    for series, pattern in zip(features.T, template.T):
        series = series.astype(np.float64)
        numerator += signal.correlate(series, pattern, mode="valid", method="direct")
        sums = np.concatenate(([0.0], np.cumsum(series)))
        squares = np.concatenate(([0.0], np.cumsum(series**2)))
        sums = sums[width:] - sums[:-width]
        squares = squares[width:] - squares[:-width]
        variance += np.maximum(squares - sums**2 / width, 0)

    scores = numerator / (np.sqrt(variance) * np.linalg.norm(template) + 1e-9)
    return np.pad(np.clip(scores, -1, 1), (-start_frame, end_frame - 1))


def detect_e(features, anchor, start_ms, end_ms, similarity_threshold, body_threshold):
    start = round(start_ms / 1000 / FRAME_SECONDS)
    end = round(end_ms / 1000 / FRAME_SECONDS)
    if not start <= 0 < end or end - start < 2:
        raise ValueError("The template must contain the anchor and span at least two frames")
    scores = template_scores(features, round(anchor / FRAME_SECONDS), start, end)
    peaks = signal.find_peaks(
        scores, height=similarity_threshold, distance=MIN_PEAK_DISTANCE
    )[0]
    has_body = [
        features[peak + BODY_START:peak + BODY_STOP, 1].max(initial=0) >= body_threshold
        for peak in peaks
    ]
    return peaks[np.asarray(has_body, dtype=bool)], scores, (start, end)


def clear_cue(sr):
    # Match listen.py's PCM cue and level.
    t = np.arange(round(.070 * sr)) / sr
    shape = np.exp(-38 * t) * np.minimum(1, t / .0008) * np.clip((.070 - t) / .008, 0, 1)
    tone = shape * (.70 * np.sin(2 * np.pi * 1780 * t) + .30 * np.sin(2 * np.pi * 2670 * t))
    return np.rint(tone / np.max(np.abs(tone)) * .62 * 32767) * (.85 / 32768)


def render_audio(source, out, samples, input_peak, block_size=AUDIO_BLOCK):
    with sf.SoundFile(source) as audio:
        sr = audio.samplerate
        cue = clear_cue(sr)
        mix_gain = .61 * .22 / max(1, input_peak)
        peaks = {"E-clear": 0.0, "E-clicks": 0.0}
        with (
            sf.SoundFile(out / "E-clear.wav", "w", sr, audio.channels, subtype="PCM_16") as clear,
            sf.SoundFile(out / "E-clicks.wav", "w", sr, 1, subtype="PCM_16") as clicks,
        ):
            start = 0
            for block in audio.blocks(blocksize=block_size, dtype="float32", always_2d=True):
                stop = start + len(block)
                ticks = np.zeros(len(block))
                first, end = np.searchsorted(samples, [start - len(cue) + 1, stop])
                for sample in samples[first:end]:
                    left, right = max(start, sample), min(stop, sample + len(cue))
                    ticks[left - start:right - start] += cue[left - sample:right - sample]
                mix = block * mix_gain + ticks[:, None]
                for name, data in (("E-clear", mix), ("E-clicks", ticks)):
                    peaks[name] = max(peaks[name], float(np.max(np.abs(data))))
                    if peaks[name] >= 1:
                        raise ValueError(f"Clipping in {name}.wav")
                clear.write(mix)
                clicks.write(ticks)
                start = stop
    return peaks


def source_sha256(source):
    with source.open("rb") as audio:
        return hashlib.file_digest(audio, "sha256").hexdigest()


def compare_excerpt(reference, samples, sr, sha256):
    meta = json.loads((reference / "run.json").read_text())
    if meta["sr"] != sr or meta["sha256"] != sha256:
        raise ValueError("The reference excerpt must use the same source and sample rate")
    with (reference / "E.csv").open(newline="") as events:
        original = [int(row["source_sample"]) for row in csv.DictReader(events)]

    low, high = np.searchsorted(samples, [meta["start_sample"], meta["end_sample"]])
    new = samples[low:high].tolist()
    matches = match_events(original, new, sr, tolerance_ms=10)
    original_matches = {target for target, _ in matches}
    new_matches = {candidate for _, candidate in matches}
    shifts = [abs(candidate - target) for target, candidate in matches]

    return {
        "start_sample": meta["start_sample"],
        "end_sample": meta["end_sample"],
        "reference_count": len(original),
        "full_count_in_excerpt": len(new),
        "tolerance_ms": 10,
        "matched": len(matches),
        "matched_at_same_sample": shifts.count(0),
        "max_absolute_shift_ms": max(shifts) * 1000 / sr if shifts else None,
        "missed_source_samples": [sample for sample in original if sample not in original_matches],
        "added_source_samples": [sample for sample in new if sample not in new_matches],
    }


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--anchor", type=float, default=92.270, help="Source seconds")
    parser.add_argument("--template-start-ms", type=float, default=-25, help="Relative to anchor")
    parser.add_argument("--template-end-ms", type=float, default=105, help="Relative to anchor, exclusive")
    parser.add_argument("--similarity-threshold", type=float, default=.65)
    parser.add_argument("--body-threshold", type=float, default=.35)
    parser.add_argument("--out", type=Path, default=Path("results/full"))
    parser.add_argument("--reference", type=Path, help="Original excerpt result directory")
    args = parser.parse_args()
    if not np.isfinite([args.anchor, args.template_start_ms, args.template_end_ms]).all():
        parser.error("Template times must be finite")
    if not 0 <= args.similarity_threshold <= 1 or not 0 <= args.body_threshold <= 1.3:
        parser.error("Similarity must be in [0, 1] and body threshold in [0, 1.3]")

    mono, sr, input_peak = read_mono(args.source)
    total_samples = len(mono)
    if not 0 <= args.anchor < total_samples / sr:
        parser.error("Anchor must be within the source duration")
    features, percentiles = band_features(mono, sr)
    del mono
    try:
        event_frames, scores, template_span = detect_e(
            features, args.anchor, args.template_start_ms, args.template_end_ms,
            args.similarity_threshold, args.body_threshold,
        )
    except ValueError as exc:
        parser.error(str(exc))

    samples = np.rint(event_frames * HOP * sr / ANALYSIS_RATE).astype(np.int64)
    in_audio = samples < total_samples
    samples, event_frames = samples[in_audio], event_frames[in_audio]
    sha256 = source_sha256(args.source)
    comparison = compare_excerpt(args.reference, samples, sr, sha256) if args.reference else None

    args.out.mkdir(exist_ok=True, parents=True)
    with (args.out / "E.csv").open("w", newline="") as events:
        writer = csv.writer(events, lineterminator="\n")
        writer.writerow(["source_sample", "source_seconds", "similarity"])
        for sample, score in zip(samples, scores[event_frames]):
            writer.writerow([sample, f"{sample / sr:.9f}", f"{score:.9f}"])

    peaks = render_audio(args.source, args.out, samples, input_peak)
    summary = {
        "source": args.source.name,
        "sha256": sha256,
        "sample_rate": sr,
        "source_samples": total_samples,
        "source_duration_seconds": total_samples / sr,
        "count": len(samples),
        "anchor_seconds": args.anchor,
        "anchor_frame_seconds": round(args.anchor / FRAME_SECONDS) * FRAME_SECONDS,
        "template_start_ms": template_span[0] * FRAME_SECONDS * 1000,
        "template_end_ms": template_span[1] * FRAME_SECONDS * 1000,
        "similarity_threshold": args.similarity_threshold,
        "body_threshold": args.body_threshold,
        "analysis_rate": ANALYSIS_RATE,
        "analysis_hop_samples": HOP,
        "normalization_percentile": 99,
        "bands_hz": BANDS,
        "band_percentiles": percentiles.tolist(),
        "render_peaks": peaks,
    }
    if comparison is not None:
        summary["excerpt_comparison"] = comparison
    (args.out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    run()
