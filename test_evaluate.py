import tempfile
import unittest
from pathlib import Path

import numpy as np
import soundfile as sf

from evaluate import evaluate_audio


class EvaluateEngineTests(unittest.TestCase):
    def test_stereo_antiphase_recovery_48k(self):
        sr = 48000
        duration = 4.0
        t = np.arange(round(sr * duration)) / sr
        mono_drone = 0.08 * np.sin(2 * np.pi * 55 * t)
        targets = [0.40, 1.05, 1.72, 2.40, 3.15]

        hits = np.zeros_like(t)
        for start in targets:
            v = t - start
            mask = (v >= 0) & (v < 0.13)
            phase = 2 * np.pi * (210 * np.maximum(v, 0) - 550 * np.maximum(v, 0) ** 2)
            hits += np.where(mask, 0.75 * np.sin(phase) * np.exp(-np.maximum(v, 0) * 14), 0.0)

        stereo = np.stack([mono_drone + hits, mono_drone - hits], axis=1).astype(np.float32)
        truth = [round(s * sr) for s in targets]

        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "antiphase_48k.wav"
            sf.write(wav, stereo, sr)
            res = evaluate_audio(
                wav,
                anchor=targets[0],
                mode="band",
                lo_hz=40,
                hi_hz=240,
                similarity=0.70,
                body=0.35,
                truth_samples=truth,
            )

        self.assertEqual(res["sample_rate"], 48000)
        m = res["metrics"]
        self.assertEqual(m["precision"], 1.0)
        self.assertEqual(m["recall"], 1.0)
        self.assertLessEqual(m["median_absolute_error_ms"], 5.0)

    def test_high_frequency_snare_and_hihat_isolation_48k(self):
        sr = 48000
        duration = 5.0
        t = np.arange(round(sr * duration)) / sr
        rng = np.random.default_rng(42)

        kicks = [0.35, 1.10, 1.85, 2.60, 3.35, 4.10]
        snares = [0.65, 1.45, 2.25, 3.05, 3.85, 4.55]
        hats = [0.48, 0.92, 1.32, 1.72, 2.12, 2.88, 3.62, 4.35]

        mix = 0.04 * np.sin(2 * np.pi * 55 * t)
        for s in kicks:
            v = t - s
            mask = (v >= 0) & (v < 0.14)
            mix += np.where(mask, 0.7 * np.sin(2 * np.pi * (140 * v - 320 * v * v)) * np.exp(-np.maximum(v, 0) * 14), 0.0)

        # Band-limited snare bursts (~2200–3800 Hz)
        noise = rng.normal(size=len(t))
        for s in snares:
            v = t - s
            env = np.where((v >= 0) & (v < 0.09), np.exp(-np.maximum(v, 0) * 30), 0.0)
            carrier = 0.55 * np.sin(2 * np.pi * 2600 * np.maximum(v, 0)) + 0.45 * np.sin(2 * np.pi * 3400 * np.maximum(v, 0))
            mix += 0.5 * env * (carrier + 0.25 * noise)

        # Crisp hi-hat ticks (~7800–9600 Hz)
        for s in hats:
            v = t - s
            env = np.where((v >= 0) & (v < 0.05), np.exp(-np.maximum(v, 0) * 55), 0.0)
            carrier = 0.5 * np.sin(2 * np.pi * 8200 * np.maximum(v, 0)) + 0.5 * np.sin(2 * np.pi * 9400 * np.maximum(v, 0))
            mix += 0.45 * env * carrier

        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "full_kit_48k.wav"
            sf.write(wav, (mix / (np.max(np.abs(mix)) + 1e-6) * 0.8).astype(np.float32), sr)

            snare_res = evaluate_audio(
                wav,
                anchor=snares[0],
                template_start_ms=-15,
                template_end_ms=75,
                mode="band",
                lo_hz=1800,
                hi_hz=4200,
                similarity=0.70,
                body=0.40,
                truth_samples=[round(s * sr) for s in snares],
            )
            hat_res = evaluate_audio(
                wav,
                anchor=hats[0],
                template_start_ms=-15,
                template_end_ms=55,
                mode="band",
                lo_hz=7000,
                hi_hz=10800,
                similarity=0.70,
                body=0.40,
                truth_samples=[round(s * sr) for s in hats],
            )

        self.assertEqual(snare_res["metrics"]["precision"], 1.0)
        self.assertEqual(snare_res["metrics"]["recall"], 1.0)
        self.assertEqual(hat_res["metrics"]["precision"], 1.0)
        self.assertEqual(hat_res["metrics"]["recall"], 1.0)

    def test_2d_subband_rejects_same_band_stationary_crosstalk(self):
        sr = 44100
        duration = 5.0
        t = np.arange(round(sr * duration)) / sr
        kicks = [0.40, 1.20, 2.00, 2.80, 3.60, 4.40]
        plucks = [0.80, 1.60, 2.40, 3.20, 4.00]

        mix = np.zeros_like(t)
        for s in kicks:
            v = t - s
            mask = (v >= 0) & (v < 0.14)
            # Sweeping pitch drop from ~195 Hz down to ~55 Hz with realistic body tail
            phase = 2 * np.pi * (195 * np.maximum(v, 0) - 500 * np.maximum(v, 0) ** 2)
            env = np.exp(-np.maximum(v, 0) * 7) * np.minimum(1.0, np.maximum(v, 0) / 0.004)
            mix += np.where(mask, 0.7 * env * np.sin(phase), 0.0)

        for s in plucks:
            v = t - s
            mask = (v >= 0) & (v < 0.14)
            # Identical amplitude envelope, stationary 165 Hz pitch in the same 40–220 Hz band
            env = np.exp(-np.maximum(v, 0) * 7) * np.minimum(1.0, np.maximum(v, 0) / 0.004)
            mix += np.where(mask, 0.7 * env * np.sin(2 * np.pi * 165 * np.maximum(v, 0)), 0.0)

        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "crosstalk.wav"
            sf.write(wav, mix.astype(np.float32), sr)
            res = evaluate_audio(
                wav,
                anchor=kicks[0],
                template_start_ms=-20,
                template_end_ms=110,
                mode="band",
                lo_hz=40,
                hi_hz=220,
                similarity=0.65,
                body=0.35,
                truth_samples=[round(s * sr) for s in kicks],
            )

        self.assertGreaterEqual(res["metrics"]["precision"], 0.9)
        self.assertEqual(res["metrics"]["recall"], 1.0)

    def test_second_real_track_smoke(self):
        track = Path(__file__).with_name("2hollis - say it again.mp3")
        if not track.is_file():
            self.skipTest("Second real track not present")
        res = evaluate_audio(
            track,
            start=10.0,
            end=30.0,
            anchor=21.375,
            mode="auto",
            similarity=0.65,
            body=0.35,
        )
        self.assertIn(res["sample_rate"], (44100, 48000))
        self.assertIn(res["mode"], ("kick", "pulse"))
        self.assertGreater(res["count"], 0)
        self.assertLess(res["elapsed_s"], 5.0)


if __name__ == "__main__":
    unittest.main()
