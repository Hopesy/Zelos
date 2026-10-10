"""Explainable candidate screening. Never labels a candidate as an accepted standard."""
import re
from collections import defaultdict


def classify(native_text, width, height, *, issues=()):
    words = [t for t in native_text if t.get('text','').strip()]
    text = [re.sub(r'\s+', '', t['text']) for t in words]
    terminal = [t for t in words if re.search(r'端子(?:排|接线)?图', re.sub(r'\s+', '', t['text']))]
    # Title blocks are on the bottom/right; a table of contents contains many
    # drawing names. A title alone is insufficient without repeated number rows.
    directory = any(re.fullmatch(r'(图纸|卷册)?目录(?:表)?', value) for value in text)
    # Some title fonts are outlines, with no readable “目录”. Multiple distinct
    # drawing titles in one aligned column are independent directory evidence.
    title_columns = defaultdict(set)
    for t in words:
        value = re.sub(r'\s+', '', t['text'])
        if len(value) >= 7 and re.search(r'(图|设计说明)$',value):
            x = min(p[0] for p in t['polygon'])
            title_columns[round(x/width*100)].add(value)
    directory = directory or any(len(values) >= 5 for values in title_columns.values())
    title = [t for t in terminal if (sum(p[1] for p in t['polygon'])/len(t['polygon']) > height*.7)]
    axes = [defaultdict(list), defaultdict(list)]
    for t in words:
        value = re.sub(r'\s+', '', t['text'])
        if not re.fullmatch(r'\d{1,3}', value): continue
        polygon = t['polygon']; x = sum(p[0] for p in polygon)/len(polygon); y = sum(p[1] for p in polygon)/len(polygon)
        # Exclude titleblock page numbers.
        if y > height*.85: continue
        for groups,coordinate in zip(axes,[x/width,y/height]): groups[round(coordinate*100)].append(int(value))
    runs = []
    for groups in axes:
        for values in groups.values():
            unique = sorted(set(values)); longest = current = 0; previous = -10
            for number in unique:
                current = current+1 if number == previous+1 else 1; longest=max(longest,current); previous=number
            if longest >= 4: runs.append(longest)
    reasons = []
    if directory:
        kind = 'non_terminal'; reasons.append('图内标题为目录，端子图名称只是目录条目')
    elif title and runs:
        kind = 'terminal_candidate'; reasons.extend(['图内标题包含端子图', f'存在连续编号行列，最长 {max(runs)} 个'])
    elif terminal or runs:
        kind = 'review_required'; reasons.append('仅有部分端子图证据，需要确认页面类型')
    elif any(re.search(r'(原理图|布置图|配置图|回路图|设计说明|联系图)', value) for value in text):
        kind = 'non_terminal'; reasons.append('图内文字指向其他图纸类型，未找到端子图标题或编号结构')
    else:
        kind = 'review_required'; reasons.append('原生文字不足以确定图纸类型')
    proposed_kind = kind
    if issues:
        kind = 'review_required'; reasons.append('转换存在需核对项，禁止自动排除或选为标准')
    return {'kind':kind, 'reasons':reasons, 'title_evidence':[t['text'] for t in title],
            'number_run_max':max(runs,default=0), 'proposed_kind':proposed_kind}
