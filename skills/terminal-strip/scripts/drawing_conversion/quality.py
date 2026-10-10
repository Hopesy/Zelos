"""Page-local conversion quality. Keep geometry defects distinct from page type."""
import re

from .renderer import entity_bounds, scene_bounds
from .mtext import decode


def title_block(entities, box, page_box):
    x0, y0, x1, y1 = page_box; width = x1-x0; height = y1-y0
    if width <= 0 or height <= 0 or not entities: return False
    # Require both a compact bottom-right location and administrative contents.
    # A block name alone is never sufficient to exempt dynamic drawing geometry.
    if box[0] < x0+width*.5 or box[3] > y0+height*.25: return False
    text = ''.join(e.get('text', '') for e in entities if e['kind'] == 'text')
    labels = ['审核', '校核', '批准', '设计', '图号', '日期', '比例', '制图', '阶段']
    return sum(label in text for label in labels) >= 4 and not re.search(r'端子|接线|短接|[Xx][Tt]?\d', text)


def assess(layout, sheet, font, transform, image_size):
    details = layout.get('issueDetails', [])
    selected = {id(entity) for entity in sheet['entities']}
    items = []
    def add(code, entities=(), handle='', *, retained=False):
        box = scene_bounds(entities, font) if entities else None
        scope = 'page'; severity = 'blocking'; reason = '转换内容尚未完整还原，需核对后处理'
        if code == 'dynamic-block' and box and title_block(entities, box, sheet['box']):
            scope = 'title_block'; severity = 'info'; reason = '动态块仅涉及右下角图签，端子内容可继续识别'
        elif retained:
            severity = 'info'; scope = 'page_extent'; reason = '图框外内容已完整保留，未裁剪'
        elif code == 'frame-not-found':
            severity = 'warning'; reason = '未找到标准图框，已保留完整画面'
        elif code == 'hatch-fill-approximation':
            reason = '填充图案尚未完整还原，需确认是否影响图形含义'
        elif code.startswith('mtext-'):
            reason = '存在未支持的文字排版，需核对文字及位置'
        entry = {'code':code, 'severity':severity, 'scope':scope, 'reason':reason}
        if handle: entry['handle'] = handle
        if box:
            a, _, _, d, tx, ty = transform; w, h = image_size
            entry['bounds'] = [(a*box[0]+tx)/w, (d*box[3]+ty)/h, (a*box[2]+tx)/w, (d*box[1]+ty)/h]
        items.append(entry)
    covered = set()
    for detail in details:
        code = detail['code']; covered.add(code)
        first = detail.get('entityStart', -1); count = detail.get('entityCount', 0)
        affected = layout['entities'][first:first+count] if first >= 0 else []
        local = [e for e in affected if id(e) in selected]
        if affected and not local: continue  # Issue belongs to a different extracted sheet.
        add(code, local, detail.get('handle', ''))
    for code in layout['issues']:
        if code not in covered: add(code)
    if layout['paperSpace'] and layout['viewportCount']: add('paper-viewport-not-rendered')
    for entity in sheet['entities']:
        if entity.get('textFormat') == 'mtext':
            for code in decode(entity['text'])[1]: add(code, [entity], entity.get('handle', ''))
    for code in sheet['issues']:
        add(code, retained=code in ('content-outside-frame', 'content-outside-frames'))
    return {'version':1, 'issues':items}
