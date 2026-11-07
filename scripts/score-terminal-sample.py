"""Score an independent terminal-row sample, never infer whole-drawing accuracy.

Usage: python scripts/score-terminal-sample.py --baseline sample-baseline.json
       --candidate original.pdf terminal-result.json [--candidate ...] --output score.json
Omit candidates to record a pending assessment. Baselines stay outside model workspaces.
Use expected_fields on each baseline row to select left_line, right_line,
function_text and/or jumper. Legacy right_line baselines remain supported.
"""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import re


def normalize(value):
    if value is None:
        return ''
    if not isinstance(value, str):
        raise ValueError('Scored values must be strings or null')
    return re.sub(r'\s+', '', value.translate(str.maketrans('‐‑‒–—−', '------')))


def sha256(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def field(value):
    if not isinstance(value, dict) or 'value' not in value:
        raise ValueError('Expected a terminal field object with a value')
    return normalize(value['value'])


def score(baseline, candidates):
    """Candidates are keyed by the independently hashed original, not filename."""
    samples = baseline['rows']
    if not samples:
        raise ValueError('Empty baseline')
    source_ids = {s['sha256'] for s in baseline['sources']}
    keys = [(r['source_sha256'], r['page'], normalize(r['strip']), normalize(r['terminal_no'])) for r in samples]
    if len(set(keys)) != len(keys) or any(key[0] not in source_ids for key in keys):
        raise ValueError('Duplicate baseline row or unknown baseline source')
    if set(candidates) - source_ids:
        raise ValueError('Candidate source is outside this baseline')
    expected_fields = []
    for sample in samples:
        expected = sample.get('expected_fields')
        if expected is None:
            expected = {'right_line': sample['right_line']}
        if not isinstance(expected, dict) or not expected or set(expected) - {
                'left_line', 'right_line', 'function_text', 'jumper'}:
            raise ValueError('Expected explicit supported fields for every baseline row')
        expected_fields.append({name: normalize(value) for name, value in expected.items()})
    observed = defaultdict(list)
    for digest, result in candidates.items():
        if result['document']['source']['sha256'] != digest:
            raise ValueError('Result source hash differs from original bytes')
        for strip in result['terminal_strips']:
            name = field(strip['strip_name'])
            for row in strip['rows']:
                number = field(row['terminal_no'])
                observed[digest, strip['page'], name, number].append((strip, row))
    details = []
    for sample, key, expected in zip(samples, keys, expected_fields):
        base = {**sample, 'expected_fields': expected}
        if 'right_line' in expected:
            base['expected_right_line'] = expected['right_line']
        if key[0] not in candidates:
            details.append({**base, 'status': 'pending_result'})
            continue
        matches = observed[key]
        reviewed = any(s.get('needs_review') or r.get('needs_review') or
                       any(isinstance(v, dict) and v.get('needs_review') for v in r.values()) for s, r in matches)
        fields = {}
        for name, value in expected.items():
            values = [field(row[name]) if name in row else None for _, row in matches]
            status = ('missing_terminal' if not matches else 'duplicate_terminal' if len(matches) > 1 else
                      'missing_field' if values[0] is None else 'exact' if values[0] == value else 'wrong_value')
            fields[name] = {'expected': value, 'observed': values, 'status': status}
        status = ('missing_terminal' if not matches else 'duplicate_terminal' if len(matches) > 1 else
                  'exact' if all(f['status'] == 'exact' for f in fields.values()) else 'wrong_fields')
        # Keep the original report shape for existing single-field consumers.
        legacy = {}
        if set(fields) == {'right_line'}:
            status = {'missing_field': 'missing_right_line_field', 'wrong_value': 'wrong_right_line'}.get(
                fields['right_line']['status'], fields['right_line']['status'])
        if 'right_line' in fields:
            legacy['observed_right_lines'] = fields['right_line']['observed']
        details.append({**base, **legacy, 'status': status, 'fields': fields,
                        'matched_rows': len(matches), 'needs_review': bool(reviewed)})
    evaluated = [r for r in details if r['status'] != 'pending_result']
    def metric(n, d):
        return {'correct': n, 'total': d, 'rate': n / d if d else None}
    field_metrics = {}
    for name in sorted({name for expected in expected_fields for name in expected}):
        values = [r['fields'][name] for r in evaluated if name in r['fields']]
        nonblank = [v for v in values if v['expected']]
        blank = [v for v in values if not v['expected']]
        for prefix, group in [('', values), ('nonblank_', nonblank), ('blank_', blank)]:
            field_metrics[prefix + name + '_exact'] = metric(sum(v['status'] == 'exact' for v in group), len(group))
    return {
        'status': 'pending' if not evaluated else 'partial' if len(evaluated) < len(details) else 'sample_scored',
        'scope': baseline.get('scope', 'Only the baseline rows and fields are scored.'),
        'baseline_method': baseline.get('method'), 'whole_drawing_accuracy_verified': False,
        'delivery_validity_checked': False,
        'sample_rows': len(details), 'evaluated_rows': len(evaluated), 'pending_rows': len(details)-len(evaluated),
        'metrics': {
            'terminal_presence': metric(sum(r['matched_rows'] > 0 for r in evaluated), len(evaluated)),
            'unique_terminal_presence': metric(sum(r['matched_rows'] == 1 for r in evaluated), len(evaluated)),
            'all_sampled_fields_exact': metric(sum(r['status'] == 'exact' for r in evaluated), len(evaluated)),
            **field_metrics,
            'duplicate_sample_keys': sum(r['status'] == 'duplicate_terminal' for r in evaluated),
            'sample_rows_flagged_for_review': sum(r['needs_review'] for r in evaluated),
        },
        'rows': details,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, required=True)
    parser.add_argument('--candidate', nargs=2, action='append', default=[], metavar=('ORIGINAL', 'RESULT'))
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    candidates, provenance = {}, []
    for original, result_path in args.candidate:
        digest = sha256(original)
        if digest in candidates:
            raise ValueError('Multiple results for the same original; select one version explicitly')
        candidates[digest] = load(result_path)
        provenance.append({'original': str(Path(original).resolve()), 'source_sha256': digest,
                           'result': str(Path(result_path).resolve()), 'result_sha256': sha256(result_path)})
    report = score(load(args.baseline), candidates)
    report.update(baseline_sha256=sha256(args.baseline), candidates=provenance)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k != 'rows'}, ensure_ascii=False))


if __name__ == '__main__':
    main()
