"""Apply an offline human review to exact source versions and export new results."""
from __future__ import annotations

import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re
import shutil

from export_results import export_results, sha256_file, utc_now, validate_final_result
from connection_network import validate_network
from merge_and_validate import add_review_item, collect_field_reviews, empty_field
from terminal_common import ContractError, load_json, unique_strings, validate_bbox, write_json
from verify_delivery import verify_delivery, artifact_path, package_delivery
from draw_evidence import draw_evidence
from draw_layout import draw_layout
from build_review import build_review

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ('terminal_no', 'left_line', 'right_line', 'jumper', 'function_text')


def key(*parts):
    return json.dumps(parts, ensure_ascii=False, separators=(',', ':'))


def apply_review(original: dict, changes: dict, coverage: dict, document_id: str) -> dict:
    result = deepcopy(original)
    if not isinstance(changes, dict) or len(changes) > 100000:
        raise ContractError('人工修改记录无效或过多')
    strips = {s['strip_id']: s for s in result['terminal_strips']}
    referenced = {((n.get('terminal_ref') or {}).get('strip_id'), (n.get('terminal_ref') or {}).get('row_id'))
                  for n in result.get('connection_network', {}).get('nodes', [])}
    known = {(s['strip_id'], r['row_id']) for s in result['terminal_strips'] for r in s['rows']}
    for identity, change in changes.items():
        if not isinstance(change, dict) or identity != key(change.get('strip_id'), change.get('row_id')):
            raise ContractError('人工修改行标识不一致')
        strip = strips.get(change['strip_id'])
        if not strip or change.get('status') not in ('pending', 'confirmed', 'question'):
            raise ContractError('人工修改端子排或状态无效')
        if not isinstance(change.get('note', ''), str) or len(change.get('note', '')) > 10000:
            raise ContractError('核对备注无效')
        if not isinstance(change.get('fields', {}), dict):
            raise ContractError('人工修改字段无效')
        for name, value in change.get('fields', {}).items():
            if name not in FIELDS or value is not None and (not isinstance(value, str) or not value.strip() or len(value) > 10000):
                raise ContractError('人工修改字段或值无效')
        row_key = (strip['strip_id'], change['row_id'])
        if change.get('added'):
            if row_key in known or not re.fullmatch(r'manual-[a-z0-9-]+', change['row_id']):
                raise ContractError('人工补行 ID 重复或无效')
            box = validate_bbox(change['added']['row_bbox_norm'])
            row = {'row_id': change['row_id'], 'sequence_index': 1, 'row_bbox_norm': box,
                   'is_partial': False, 'needs_review': True, 'review_reasons': ['manual_review_required'],
                   **{name: empty_field(required=name == 'terminal_no') for name in FIELDS[:4]}}
            after = next((i for i, r in enumerate(strip['rows']) if r['row_id'] == change.get('after_id')), len(strip['rows']) - 1)
            strip['rows'].insert(after + 1, row)
            known.add(row_key)
        elif row_key not in known:
            raise ContractError('人工修改引用了不存在的端子行')
        if change.get('deleted') and row_key in referenced:
            raise ContractError('删除行仍被连接网络引用，请同步修正拓扑，不能丢弃连接')
    queue, seen = [], set()
    # Preserve non-row issues: row confirmation cannot resolve unknown strip
    # identity, orientation, cable connectivity or project coverage by implication.
    for issue in original['review_queue']:
        if not re.match(r'^/terminal_strips/\d+/rows/', issue['target_path']):
            add_review_item(queue, seen, target_path=issue['target_path'], reason_code=issue['reason_code'],
                            evidence_ids=issue['evidence_ids'], candidates=issue['candidates'])
    if result.get('connection_network') and any(c.get('added') or c.get('deleted') or c.get('bbox') or set(c.get('fields', {})) & set(FIELDS[:4]) for c in changes.values()):
        network = result['connection_network']
        network['needs_review'] = True
        network['review_reasons'] = unique_strings([*network['review_reasons'], 'manual_review_required'])
        add_review_item(queue, seen, target_path='/connection_network', reason_code='manual_review_required')
        next(q for q in queue if q['target_path'] == '/connection_network' and q['reason_code'] == 'manual_review_required')['message'] = '人工调整了端子、连接文字或位置，原连接网络保留，需同步核对拓扑'
    evidence_ids = {e['evidence_id'] for e in result['evidence']}
    for si, strip in enumerate(result['terminal_strips']):
        base = f'/terminal_strips/{si}'
        strip['rows'] = [r for r in strip['rows'] if not changes.get(key(strip['strip_id'], r['row_id']), {}).get('deleted')]
        reasons = list(strip['strip_name']['review_reasons']) + list(strip['orientation']['review_reasons'])
        for ri, row in enumerate(strip['rows']):
            row['sequence_index'] = ri + 1
            change = changes.get(key(strip['strip_id'], row['row_id']), {})
            status = change.get('status', 'pending')
            if change.get('bbox'):
                row['row_bbox_norm'] = validate_bbox(change['bbox'])
            box = validate_bbox(row['row_bbox_norm'])
            region = strip['bbox_norm']
            if box[2] <= region[0] or box[0] >= region[2] or box[3] <= region[1] or box[1] >= region[3]:
                raise ContractError('人工端子行不在所属端子排区域内')
            if status == 'confirmed' and change.get('fields', {}).get('terminal_no', row['terminal_no']['value']) is None:
                raise ContractError('不能确认缺少端子号的行')
            for name, value in change.get('fields', {}).items():
                item = row.setdefault(name, empty_field())
                ev_id = f'manual:{strip["strip_id"]}:{row["row_id"]}:{name}'
                if ev_id in evidence_ids:
                    # Successive review rounds keep the prior evidence untouched.
                    ev_id += ':' + hashlib.sha256(document_id.encode()).hexdigest()[:12]
                if ev_id in evidence_ids:
                    raise ContractError('人工证据 ID 重复')
                evidence_ids.add(ev_id)
                result['evidence'].append({'evidence_id': ev_id, 'page': strip['page'], 'region_id': strip['region_id'],
                    'tile_id': None, 'kind': 'linework' if name == 'jumper' else 'cell', 'coordinate_space': 'page_normalized',
                    'bbox_norm': box, 'raw_text': value, 'confidence': 1 if value is not None else None,
                    'source': 'manual', 'source_response': 'human-review.json'})
                item.update(value=value, confidence=1 if value is not None else None, evidence_ids=[ev_id], candidates=[])
            row_reasons = []
            for name in FIELDS:
                if name not in row:
                    continue
                item = row[name]
                if status == 'confirmed':
                    item.update(needs_review=False, review_reasons=[], candidates=[])
                elif name in change.get('fields', {}):
                    item.update(needs_review=True, review_reasons=['manual_review_required'], candidates=[])
                if name == 'terminal_no' and item['value'] is None:
                    item['review_reasons'] = unique_strings([*item['review_reasons'], 'missing_required_field'])
                    item['needs_review'] = True
                if any(eid not in evidence_ids for eid in item['evidence_ids']):
                    raise ContractError('字段引用了不存在的证据')
                collect_field_reviews(item, f'{base}/rows/{ri}/{name}', queue, seen)
                row_reasons.extend(item['review_reasons'])
            if status == 'confirmed':
                row['is_partial'] = False
            else:
                row_reasons.append('manual_review_required')
                add_review_item(queue, seen, target_path=f'{base}/rows/{ri}', reason_code='manual_review_required')
                queue[-1]['message'] = change.get('note') or ('人工存疑，待进一步核对' if status == 'question' else '尚未人工核对')
            if row['is_partial']:
                row_reasons.append('tile_boundary_partial')
                add_review_item(queue, seen, target_path=f'{base}/rows/{ri}', reason_code='tile_boundary_partial')
            row['review_reasons'] = unique_strings(row_reasons)
            row['needs_review'] = bool(row['review_reasons'])
            reasons.extend(row['review_reasons'])
        if coverage.get(key(document_id, strip['strip_id'])) is not True or any(r['needs_review'] for r in strip['rows']):
            reasons.append('manual_review_required')
            add_review_item(queue, seen, target_path=base, reason_code='manual_review_required')
        for issue in queue:
            if issue['target_path'] == base or issue['target_path'].startswith(base + '/'):
                reasons.append(issue['reason_code'])
        strip['review_reasons'] = unique_strings(reasons)
        strip['needs_review'] = bool(strip['review_reasons'])
    for pi, page in enumerate(result['pages']):
        strips_on_page = [s for s in result['terminal_strips'] if s['page'] == page['page']]
        reasons = [reason for s in strips_on_page for reason in s['review_reasons']]
        reasons.extend(q['reason_code'] for q in queue if q['target_path'] == f'/pages/{pi}')
        page.update(structured_row_count=sum(len(s['rows']) for s in strips_on_page),
                    terminal_region_count=len(strips_on_page), needs_review=bool(reasons), review_reasons=unique_strings(reasons))
    if result.get('connection_network'):
        network_errors, network_reviews = validate_network(result['connection_network'], result['terminal_strips'], evidence_ids)
        if network_errors:
            raise ContractError('人工修改后的连接网络无效: ' + json.dumps(network_errors[:5], ensure_ascii=False))
        for issue in network_reviews:
            add_review_item(queue, seen, **issue)
        if network_reviews:
            result['connection_network']['needs_review'] = True
            result['connection_network']['review_reasons'] = unique_strings([
                *result['connection_network']['review_reasons'], *[q['reason_code'] for q in network_reviews]])
        result['validation']['topology_valid'] = True
    if any('function_text' in r for s in result['terminal_strips'] for r in s['rows']):
        result['schema_version'] = '1.1.0'
        result['provenance']['features'] = unique_strings([*result['provenance'].get('features', []), 'semantic_fields'])
    result['review_queue'] = queue
    result['result_status'] = 'needs_review' if queue else 'valid'
    result['validation'].update(checked_at_utc=utc_now(), excel_consistent=None)
    # Explicitly verify all geometry and references after edits. Existing topology
    # is retained; deleting a referenced row was rejected before reaching here.
    for evidence in result['evidence']:
        validate_bbox(evidence['bbox_norm'])
    probe = deepcopy(result)
    probe['validation']['excel_consistent'] = True
    errors = validate_final_result(probe, ROOT / 'references/terminal-result.schema.json')
    if errors:
        raise ContractError('; '.join(errors[:5]))
    result['provenance']['scripts'].append({'name': 'finalize_review.py', 'version': '1.0.0', 'sha256': sha256_file(Path(__file__))})
    return result


def finalize(review_path: Path, task_dirs: list[Path], output: Path):
    if output.exists():
        raise ContractError('请使用新的输出目录，不覆盖原识别结果或已有核对成果')
    value = load_json(review_path)
    state = value.get('state', value)
    if state.get('schema_version') != 'terminal-review-1.0':
        raise ContractError('不支持的人工核对文件')
    sources = {sha256_file(task / 'terminal-result.json'): task.resolve() for task in task_dirs}
    versions = sorted(sources)
    bundle_id = hashlib.sha256('|'.join(versions).encode()).hexdigest()
    if state.get('versions') != versions or state.get('bundle_id') != bundle_id:
        raise ContractError('人工核对记录与原始识别版本不匹配')
    if not isinstance(state.get('edits'), dict) or not isinstance(state.get('coverage'), dict) or set(state['edits']) - set(sources):
        raise ContractError('人工核对数据无效')
    prepared = []
    for identity, task in sources.items():
        original = load_json(task / 'terminal-result.json')
        errors = validate_final_result(original, ROOT / 'references/terminal-result.schema.json')
        if errors or original['result_status'] == 'invalid':
            raise ContractError('原始结果未通过规范校验')
        result = apply_review(original, state['edits'].get(identity, {}), state['coverage'], identity)
        package = verify_delivery(task)
        if not package['delivery_valid']:
            raise ContractError('原证据包不完整，不能生成可移交修正版：' + '; '.join(package['errors'][:5]))
        prepared.append((identity, task, original, result, package))
    output.mkdir(parents=True, exist_ok=False)
    report = []
    for index, (identity, task, original, result, package) in enumerate(prepared, 1):
        target = output / f'{index:02d}-{task.name}'
        target.mkdir()
        regenerated = {'terminal-result.json', 'terminal-result.xlsx', 'terminal-result.draft.json',
                       'review-queue.json', 'validation-report.json', 'recognition-report.md', 'terminal-review.html',
                       'human-review.json', 'original-terminal-result.json'}
        for item in package['files']:
            if item['path'] in regenerated or item['path'].startswith('evidence/'):
                continue
            source = artifact_path(task, item['path'])
            destination = target / item['path']
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
            if sha256_file(destination) != item['sha256']:
                raise ContractError('复制期间原证据发生变化：' + item['path'])
        # Retain source values and audit evidence. No source package is mutated.
        write_json(target / 'original-terminal-result.json', original)
        write_json(target / 'human-review.json', {'source_result_sha256': identity, 'source_directory': str(task), 'review': value})
        draft = target / 'terminal-result.draft.json'
        write_json(draft, result)
        files = export_results(draft, target)
        draw_layout(target / 'manifest.json', target / 'layout.json')
        draw_evidence(target / 'manifest.json', target / 'terminal-result.json')
        build_review([target], target / 'terminal-review.html')
        verified = verify_delivery(target)
        if not verified['delivery_valid']:
            raise ContractError('修正版完整交付校验失败：' + '; '.join(verified['errors'][:5]))
        write_json(target / 'delivery-manifest.json', verified)
        archive = output / (target.name + '.zip')
        package_delivery(target, archive, verified)
        files.update(delivery_manifest=target / 'delivery-manifest.json', archive=archive)
        report.append({'source': str(task), 'output': str(target.resolve()), 'result_status': result['result_status'],
                       'files': {name: str(path) for name, path in files.items()}})
    write_json(output / 'human-review-index.json', report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--review', type=Path, required=True)
    parser.add_argument('--task-dir', type=Path, required=True, action='append')
    parser.add_argument('--output-dir', type=Path, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(finalize(args.review, args.task_dir, args.output_dir), ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SystemExit(str(error)) from error


if __name__ == '__main__':
    main()
