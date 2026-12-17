import tempfile
import unittest
from pathlib import Path

import numpy as np
from scipy import signal
import soundfile as sf

from experiment import detect, spectrum
from full_e import band_features, clear_cue, detect_e, render_audio, template_scores


class FullETests(unittest.TestCase):
    def test_batched_features_match_original_stft(self):
        mono = np.random.default_rng(14).normal(size=88243).astype(np.float32)
        sr = 44100
        features, _ = band_features(mono, sr, block_frames=37)
        low = signal.resample_poly(mono / (np.max(np.abs(mono)) + 1e-9), 4000, sr)
        frequencies, _, magnitudes = spectrum(low, 4000, .045, .0025)
        for i, (lo, hi) in enumerate(((30, 85), (85, 170), (170, 300))):
            band = np.linalg.norm(magnitudes[(frequencies >= lo) & (frequencies < hi)], axis=0)
            expected = np.minimum(band / (np.percentile(band, 99) + 1e-9), 1.3)
            np.testing.assert_allclose(features[:, i], expected, atol=2e-7)

    def test_scores_match_original_e_on_excerpt(self):
        song = Path(__file__).with_name("EmoCosine,mami - Star Ride (feat. mami).mp3")
        if not song.is_file():
            self.skipTest("Reference song is unavailable")
        with sf.SoundFile(song) as audio:
            sr = audio.samplerate
            start, end = round(92.1 * sr), round(112.1 * sr)
            mono = audio.read(end, dtype="float32", always_2d=True)[start:].mean(axis=1)

        original_events, (_, _, original_scores) = detect(mono, sr, .17)
        features, _ = band_features(mono, sr)
        frames, scores, _ = detect_e(features, .17, -25, 105, .65, .35)
        self.assertEqual(len(frames), 76)
        np.testing.assert_allclose(frames * .0025, original_events["E"], atol=1e-10)
        active = np.abs(original_scores) > 1e-4
        np.testing.assert_allclose(scores[active], original_scores[active], atol=1e-5)

    def test_custom_template_matches_window_calculation(self):
        features = np.random.default_rng(8).random((150, 3))
        scores = template_scores(features, 60, -7, 23)
        windows = np.lib.stride_tricks.sliding_window_view(features, 30, axis=0)
        centered = windows - windows.mean(axis=2, keepdims=True)
        template = centered[53]
        expected = (centered * template).sum(axis=(1, 2))
        expected /= np.linalg.norm(centered, axis=(1, 2)) * np.linalg.norm(template) + 1e-9
        np.testing.assert_allclose(scores, np.pad(expected, (7, 22)), atol=1e-10)

    def test_streamed_cue_crosses_block_boundary_and_truncates_at_end(self):
        sr = 8000
        positions = np.array([191, 1150])
        with tempfile.TemporaryDirectory() as temp_dir:
            out = Path(temp_dir)
            source = out / "source.wav"
            sf.write(source, np.zeros((1200, 2)), sr)
            render_audio(source, out, positions, 0, block_size=193)
            cues, _ = sf.read(out / "E-clicks.wav")
            mix, _ = sf.read(out / "E-clear.wav")
        cue = clear_cue(sr)
        expected = np.zeros(1200)
        for pos in positions:
            expected[pos:pos + len(cue)] = cue[:len(expected) - pos]
        np.testing.assert_allclose(cues, expected, atol=1 / 32768, rtol=0)
        np.testing.assert_array_equal(mix[:, 0], cues)
        np.testing.assert_array_equal(mix[:, 1], cues)


if __name__ == "__main__":
    unittest.main()
