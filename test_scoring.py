import unittest

from scoring import match_events, score_events


class MatchEventsTests(unittest.TestCase):
    def test_maximizes_hits_before_minimizing_error(self):
        self.assertEqual(match_events([125, 100], [110, 80], 1000), [(100, 80), (125, 110)])

    def test_minimizes_total_error_for_dense_double_hit(self):
        self.assertEqual(
            match_events([100, 112], [94, 103, 111, 117], 1000),
            [(100, 103), (112, 111)],
        )

    def test_tolerance_boundary_at_both_sample_rates(self):
        for sr in (44100, 48000):
            with self.subTest(sr=sr):
                limit = 30 * sr // 1000
                for offset in (-limit, limit):
                    self.assertEqual(match_events([sr], [sr + offset], sr), [(sr, sr + offset)])
                self.assertEqual(match_events([sr], [sr - limit - 1, sr + limit + 1], sr), [])

    def test_fractional_sample_tolerance_does_not_round_up(self):
        self.assertEqual(match_events([2000], [2661], 44100, tolerance_ms=15), [(2000, 2661)])
        self.assertEqual(match_events([2000], [2662], 44100, tolerance_ms=15), [])

    def test_duplicate_predictions_count_as_false_positives(self):
        score = score_events([100, 110], [105, 105, 105], 1000)
        self.assertEqual(score["hits"], 1)
        self.assertEqual(score["false_positives"], 2)
        self.assertEqual(score["false_negatives"], 1)
        self.assertAlmostEqual(score["precision"], 1 / 3)
        self.assertEqual(score["recall"], 0.5)


class ScoreEventsTests(unittest.TestCase):
    def test_empty_target_and_prediction_cases(self):
        empty = score_events([], [], 1000, duration_samples=30_000)
        self.assertIsNone(empty["precision"])
        self.assertIsNone(empty["recall"])
        self.assertIsNone(empty["hit_rate_15ms"])
        self.assertIsNone(empty["median_absolute_error_ms"])
        self.assertIsNone(empty["p90_absolute_error_ms"])
        self.assertIsNone(empty["median_signed_error_ms"])
        self.assertEqual(empty["false_positives_per_minute"], 0)
        self.assertEqual(empty["false_negatives_per_minute"], 0)

        silence = score_events([], [0, 50], 1000, duration_samples=30_000)
        self.assertEqual(silence["precision"], 0)
        self.assertIsNone(silence["recall"])
        self.assertEqual(silence["false_positives_per_minute"], 4)

        missed = score_events([0, 50], [], 1000, duration_samples=30_000)
        self.assertIsNone(missed["precision"])
        self.assertEqual(missed["recall"], 0)
        self.assertEqual(missed["hit_rate_15ms"], 0)
        self.assertEqual(missed["false_negatives_per_minute"], 4)

    def test_error_percentiles_and_15ms_rate(self):
        score = score_events([100, 200, 300, 400], [115, 216, 304, 500], 1000)
        self.assertEqual(score["hits_within_15ms"], 2)
        self.assertEqual(score["hit_rate_15ms"], 0.5)
        self.assertEqual(score["median_absolute_error_ms"], 15)
        self.assertAlmostEqual(score["p90_absolute_error_ms"], 15.8)
        self.assertEqual(score["median_signed_error_ms"], 15)
        self.assertIsNone(score["false_positives_per_minute"])

    def test_signed_bias_distinguishes_early_and_late(self):
        for shift_ms in (-20, 20):
            for sr in (44100, 48000):
                with self.subTest(shift_ms=shift_ms, sr=sr):
                    target = [sr, 2 * sr, 3 * sr]
                    predicted = [sample + shift_ms * sr // 1000 for sample in target]
                    score = score_events(target, predicted, sr)
                    self.assertEqual(score["recall"], 1)
                    self.assertAlmostEqual(score["median_signed_error_ms"], shift_ms)
                    self.assertAlmostEqual(score["median_absolute_error_ms"], 20)

    def test_rejects_invalid_sampling_parameters(self):
        with self.assertRaises(ValueError):
            match_events([], [], 0)
        with self.assertRaises(ValueError):
            match_events([], [], 1000, tolerance_ms=-0.5)
        with self.assertRaises(ValueError):
            score_events([], [], 1000, duration_samples=-1)


if __name__ == "__main__":
    unittest.main()
