"""Synthetic metric edge cases; these do not establish real recognition accuracy."""
from copy import deepcopy
from pathlib import Path
import runpy
import unittest

score = runpy.run_path(str(Path(__file__).parents[2] / 'scripts/score-terminal-sample.py'))['score']


class SampleScoreTests(unittest.TestCase):
    def setUp(self):
        self.baseline = {'sources': [{'sha256': 'a'}, {'sha256': 'b'}], 'rows': [
            {'source_sha256': 'a', 'page': 1, 'strip': '-X17', 'terminal_no': '15A', 'right_line': '+TA-1A:S1'},
            {'source_sha256': 'a', 'page': 1, 'strip': '-X17', 'terminal_no': '16', 'right_line': ''},
            {'source_sha256': 'b', 'page': 1, 'strip': 'ZD', 'terminal_no': '1', 'right_line': '1DK-3'},
        ]}
        self.result = {'document': {'source': {'sha256': 'a'}}, 'terminal_strips': [
            {'page': 1, 'strip_name': {'value': '-X17'}, 'rows': [
                {'terminal_no': {'value': '15A'}, 'right_line': {'value': '+TA–1A:S1'}},
                {'terminal_no': {'value': '16'}, 'right_line': {'value': None}},
            ]}
        ]}

    def test_pending_is_not_zero_or_perfect_accuracy(self):
        report = score(self.baseline, {})
        self.assertEqual(report['status'], 'pending')
        self.assertIsNone(report['metrics']['right_line_exact']['rate'])
        self.assertEqual(report['pending_rows'], 3)

    def test_partial_denominator_and_blank_are_explicit(self):
        report = score(self.baseline, {'a': self.result})
        self.assertEqual(report['status'], 'partial')
        self.assertEqual(report['metrics']['right_line_exact'], {'correct': 2, 'total': 2, 'rate': 1})
        self.assertEqual(report['pending_rows'], 1)
        self.assertFalse(report['whole_drawing_accuracy_verified'])

    def test_duplicate_does_not_choose_the_correct_answer(self):
        rows = self.result['terminal_strips'][0]['rows']
        rows.append(deepcopy(rows[0]))
        rows[-1]['right_line']['value'] = 'wrong'
        report = score(self.baseline, {'a': self.result})
        self.assertEqual(report['metrics']['duplicate_sample_keys'], 1)
        self.assertEqual(report['metrics']['right_line_exact']['correct'], 1)

    def test_missing_field_is_not_a_correct_blank_and_suffix_is_preserved(self):
        rows = self.result['terminal_strips'][0]['rows']
        rows[0]['terminal_no']['value'] = '15'
        del rows[1]['right_line']
        report = score(self.baseline, {'a': self.result})
        self.assertEqual([r['status'] for r in report['rows']],
                         ['missing_terminal', 'missing_right_line_field', 'pending_result'])

    def test_plus_sign_and_review_flag_are_preserved(self):
        row = self.result['terminal_strips'][0]['rows'][0]
        row['right_line'] = {'value': 'TA-1A:S1', 'needs_review': True}
        report = score(self.baseline, {'a': self.result})
        self.assertEqual(report['rows'][0]['status'], 'wrong_right_line')
        self.assertEqual(report['metrics']['sample_rows_flagged_for_review'], 1)

    def test_wrong_source_and_duplicate_baseline_are_rejected(self):
        self.result['document']['source']['sha256'] = 'b'
        with self.assertRaisesRegex(ValueError, 'hash'):
            score(self.baseline, {'a': self.result})
        self.baseline['rows'].append(self.baseline['rows'][0])
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            score(self.baseline, {})

    def test_semantic_roles_and_per_field_denominators(self):
        self.baseline['rows'][0]['expected_fields'] = {
            'left_line': '+TA-1A:S1', 'function_text': '保护电流A相'}
        self.baseline['rows'][1]['expected_fields'] = {'left_line': None}
        rows = self.result['terminal_strips'][0]['rows']
        rows[0]['left_line'] = {'value': None}
        rows[0]['function_text'] = {'value': '保护电流A相'}
        rows[1]['left_line'] = {'value': None}
        report = score(self.baseline, {'a': self.result})
        self.assertEqual(report['metrics']['left_line_exact'], {'correct': 1, 'total': 2, 'rate': .5})
        self.assertEqual(report['metrics']['function_text_exact']['total'], 1)
        self.assertIsNone(report['metrics']['right_line_exact']['rate'])
        self.assertEqual(report['rows'][0]['fields']['left_line']['status'], 'wrong_value')
        self.assertEqual(report['metrics']['all_sampled_fields_exact']['correct'], 1)

    def test_missing_optional_field_and_explicit_blank_are_distinct(self):
        self.baseline['rows'][0]['expected_fields'] = {'function_text': None}
        report = score(self.baseline, {'a': self.result})
        self.assertEqual(report['rows'][0]['fields']['function_text']['status'], 'missing_field')
        self.assertEqual(report['metrics']['blank_function_text_exact']['correct'], 0)

    def test_unknown_or_empty_fields_fail_before_scoring(self):
        for expected in [{}, {'left_lien': 'x'}]:
            self.baseline['rows'][0]['expected_fields'] = expected
            with self.assertRaisesRegex(ValueError, 'supported fields'):
                score(self.baseline, {})


if __name__ == '__main__':
    unittest.main()
