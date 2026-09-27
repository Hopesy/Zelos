"""Assemble existing browser captures; never renders or modifies screenshot pixels."""
from pathlib import Path
import json
import shutil
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
QA = ROOT / 'qa'
AUDIT = ROOT.parent / 'workbuddy-design-audit'
sources = json.loads((AUDIT / 'page-captures.json').read_text(encoding='utf-8-sig'))
(QA / 'reference').mkdir(exist_ok=True)
for shot in sorted((QA / 'screenshots').glob('*.png')):
    with Image.open(shot) as img:
        fmt = img.format
    if fmt == 'JPEG':
        destination = shot.with_suffix('.jpg')
        assert destination.parent.resolve() == (QA / 'screenshots').resolve()
        shot.replace(destination)

manifest = []
for item in sources:
    reference = AUDIT / item['file']
    shutil.copy2(reference, QA / 'reference' / reference.name)
    current = QA / 'screenshots' / (item['id'] + '.jpg')
    with Image.open(current) as img:
        dimensions = list(img.size)
    expected = [item['width'], item['height']]
    assert dimensions == expected, (item['id'], dimensions, expected)
    manifest.append({
        'id': item['id'], 'group': item['group'], 'note': item['note'],
        'width': expected[0], 'height': expected[1],
        'reference': 'reference/' + reference.name,
        'replica': 'screenshots/' + current.name,
        'dimensionsMatch': True,
    })

(QA / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
template = (ROOT / 'scripts' / 'qa-template.html').read_text(encoding='utf-8')
template = template.replace('__MANIFEST__', json.dumps(manifest, ensure_ascii=False).replace('</', '<\\/'))
(QA / 'index.html').write_text(template, encoding='utf-8')
print(f'Prepared {len(manifest)} reference/replica pairs with matching viewport dimensions.')
