"""Validate explicit visual observations against canonical terminal fields.

The host supplies hashes of images actually returned to the Agent. Observations
remain reviewable model judgments; this gate checks coverage and consistency.
"""
from pathlib import Path
from prepare_pages import sha256_file
from terminal_common import load_json

POLICY = 'zelos.terminal-quality.v1'
ROLES = {'device_terminal': 'left_line', 'external_wire': 'right_line',
         'function': 'function_text', 'drawing_left': 'left_line', 'drawing_right': 'right_line'}


def verify_quality_audit(root, result, crops, add, *, required=False, visual_hashes=None):
    errors, warnings = [], []
    summary = {'policy': POLICY, 'required': required, 'tiles': 0, 'reviewedTiles': 0,
               'hostViewedTiles': 0 if visual_hashes is not None else None,
               'hostReceiptsChecked': visual_hashes is not None,
               'rows': 0, 'auditedRows': 0, 'jumperGroups': 0}
    path = root / 'recognition-audit.json'
    if not path.is_file():
        (errors if required else warnings).append('缺少 recognition-audit.json：逐 tile 视觉核对、连接片和字段口径待验收')
        return errors, warnings, summary
    audit = load_json(add('recognition-audit.json'))
    def check(ok, message):
        if not ok:
            errors.append(message)
    check(audit.get('schema_version') == POLICY, '视觉核对记录版本无效')
    check(audit.get('result_json_sha256') == sha256_file(root / 'terminal-result.json'), '视觉核对记录与最终 JSON 版本不一致')
    evidence = {item['evidence_id']: item for item in result['evidence']}
    def valid_evidence(ids, page, label):
        check(isinstance(ids, list) and bool(ids) and all(i in evidence and evidence[i]['page'] == page for i in ids), label + ' 缺少同页原图证据')
    tiles = {tile['tile_id']: tile for region in crops['regions'] for tile in region['tiles']}
    views = audit.get('views', [])
    check(isinstance(views, list), 'views 必须为数组')
    views = views if isinstance(views, list) else []
    check(len(views) == len(tiles) and {v.get('tile_id') for v in views if isinstance(v, dict)} == set(tiles), '视觉核对 tile 集合重复、遗漏或越界')
    viewed = set(visual_hashes or [])
    summary['tiles'] = len(tiles)
    for view in views:
        if not isinstance(view, dict) or view.get('tile_id') not in tiles:
            continue
        tile = tiles[view['tile_id']]
        digest = sha256_file(add(tile['image']))
        reviewed = view.get('status') == 'reviewed' and view.get('image_sha256') == digest
        check(reviewed, f"{view['tile_id']}: 视觉核对待完成或图片版本已变化")
        summary['reviewedTiles'] += int(reviewed)
        if visual_hashes is not None:
            check(digest in viewed, f"{view['tile_id']}: 缺少宿主图片查看回执，请用 read/view_image 打开该 tile")
            summary['hostViewedTiles'] += int(digest in viewed)
    strips = {strip['strip_id']: strip for strip in result['terminal_strips']}
    rows = {(strip['strip_id'], row['row_id']): (strip, row) for strip in strips.values() for row in strip['rows']}
    summary['rows'] = len(rows)
    observations = audit.get('rows', [])
    check(isinstance(observations, list), 'rows 必须为数组')
    observations = observations if isinstance(observations, list) else []
    keys = [(item.get('strip_id'), item.get('row_id')) for item in observations if isinstance(item, dict)]
    check(len(keys) == len(rows) and set(keys) == set(rows), '逐行核对记录重复、遗漏或越界')
    groups = audit.get('jumper_groups', [])
    check(isinstance(groups, list), 'jumper_groups 必须为数组')
    groups = groups if isinstance(groups, list) else []
    membership = {}
    for group in groups:
        if not isinstance(group, dict):
            errors.append('连接片组格式无效'); continue
        strip = strips.get(group.get('strip_id'))
        members = group.get('row_ids', [])
        if not strip or not isinstance(members, list) or not members or any((strip['strip_id'], r) not in rows for r in members):
            errors.append('连接片组引用了未知端子行'); continue
        ordered = [r for r in strip['rows'] if r['row_id'] in members]
        check(len(members) == len(ordered), '连接片组端点重复')
        check(len(ordered) >= 2 or group.get('grounded') is True, '连接片组需要多个明确端点或接地端点')
        numbered = all(r['terminal_no']['value'] for r in ordered)
        if not numbered:
            check(group.get('needs_review') is True and isinstance(group.get('review_reason'), str)
                  and bool(group['review_reason'].strip()), '连接片组端点编号待确认：保留完整 row_ids 并填写 needs_review 和 review_reason')
            warnings.append(f"{strip['strip_id']}: 连接片包含无编号端子，完整成员保留在审计记录中待复核")
        label = ('-'.join(str(r['terminal_no']['value']) for r in ordered) + (';PE' if group.get('grounded') is True else '')) if numbered else None
        ids = group.get('evidence_ids', [])
        valid_evidence(ids, strip['page'], label or '无编号端子连接片组')
        check(any(evidence.get(i, {}).get('kind') in ('linework', 'text_box') for i in ids), (label or '无编号端子连接片组') + ' 需要线条或短接文字证据')
        for row in ordered:
            key = (strip['strip_id'], row['row_id'])
            check(key not in membership, f'{key}: 连接片组重复覆盖端子')
            membership[key] = label
            check(row['jumper']['value'] == label, f'{key}: 连接片各成员应统一记录 {label}')
            check(set(ids).issubset(row['jumper']['evidence_ids']), f'{key}: 连接片字段缺少组证据')
            if not numbered:
                check(row['jumper'].get('needs_review') and row.get('needs_review'), f'{key}: 含无编号成员的连接片整组需进入复核')
        summary['jumperGroups'] += 1
    for item in observations:
        if not isinstance(item, dict):
            continue
        key = (item.get('strip_id'), item.get('row_id'))
        if key not in rows:
            continue
        strip, row = rows[key]
        summary['auditedRows'] += 1
        state = item.get('jumper_state')
        check(state in ('none', 'present', 'uncertain'), f'{key}: 连接片检查待完成')
        if state == 'present':
            check(key in membership and membership[key] is not None, f'{key}: 已观察到连接片，尚缺组端点与逐行结果')
        elif state == 'none':
            check(key not in membership and row['jumper']['value'] is None, f'{key}: 连接片观察与结果冲突')
        elif state == 'uncertain':
            check(row['jumper']['needs_review'] and row['needs_review'], f'{key}: 连接片待确认项需要进入复核')
        fields = item.get('fields', [])
        check(isinstance(fields, list), f'{key}: fields 必须为数组')
        fields = fields if isinstance(fields, list) else []
        assigned = set()
        for field in fields:
            if not isinstance(field, dict):
                errors.append(f'{key}: 字段观察格式无效'); continue
            target = ROLES.get(field.get('role'))
            check(target is not None and target not in assigned, f'{key}: 字段角色未知或重复')
            if target is None:
                continue
            assigned.add(target)
            actual = row.get(target, {})
            if field.get('role') in ('drawing_left', 'drawing_right'):
                check(actual.get('needs_review') and row['needs_review'], f'{key}/{target}: 业务角色待确认需进入复核')
            check(isinstance(field.get('value'), str) and bool(field['value'].strip()) and actual.get('value') == field['value'], f'{key}: {field.get("role")} 应原样保存在 {target}，含所有可见连接标识')
            ids = field.get('evidence_ids', [])
            valid_evidence(ids, strip['page'], f'{key}/{target}')
            check(set(ids).issubset(actual.get('evidence_ids', [])), f'{key}/{target}: 字段证据未保留')
        for name in ('left_line', 'right_line', 'function_text'):
            check(row.get(name, {}).get('value') is None or name in assigned, f'{key}/{name}: 缺少字段角色核对记录')
    return errors, warnings, summary
