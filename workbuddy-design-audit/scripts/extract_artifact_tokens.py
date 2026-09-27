"""Extract sourced artifact UI design tokens from installed WorkBuddy CSS."""
import hashlib
import json
import pathlib
import struct
import tinycss2

root = pathlib.Path(__file__).resolve().parents[1]
asar = pathlib.Path(r'C:\Program Files\WorkBuddy\resources\app.asar')
source = '/renderer/assets/ui-docs-viewer-vyeRSI5f.css'
with asar.open('rb') as archive:
    header = struct.unpack('<4I', archive.read(16))
    tree = json.loads(archive.read(header[3]))

    def read(path):
        item = tree
        for part in path.strip('/').split('/'):
            item = item['files'][part]
        archive.seek(8 + header[1] + int(item['offset']))
        return archive.read(item['size']).decode('utf8')

    version = json.loads(read('/package.json'))['version']
    css = read(source)

rules = tinycss2.parse_stylesheet(css, skip_whitespace=True, skip_comments=True)
specs = []

def group(prefix, selector, props):
    for prop in props.split():
        specs.append((prefix + '.' + prop.removeprefix('--sidebar-next-'), selector, prop))

group('panel', '.sidebar-next', '--sidebar-next-panel-motion-duration --sidebar-next-panel-motion-easing --sidebar-next-top-rail-height --sidebar-next-preview-titlebar-height --sidebar-next-top-rail-x --sidebar-next-sidebar-content-min-width')
group('overview', '.sidebar-next-main-header .sidebar-next-overview-popover', 'width height max-height border-radius box-shadow background')
group('overview.header', '.sidebar-next-main-header .sidebar-next-overview-popover-header', 'height padding gap')
group('tabs', '.artifact-tabs__list', 'gap overflow-x')
group('tab', '.artifact-tab', 'flex min-width max-width height gap padding font-size line-height font-weight border-radius transition')
group('card', '.artifact-slot-panel__card', 'height gap padding border-radius background transition')
group('cards', '.artifact-slot-panel__grid', 'grid-template-columns gap margin-top')
group('header', '.sidebar-next-main-header', 'padding gap border-bottom')

tokens = {}
for name, selector, prop in specs:
    found = None
    for rule in rules:
        if rule.type != 'qualified-rule':
            continue
        if tinycss2.serialize(rule.prelude).strip() != selector:
            continue
        for declaration in tinycss2.parse_declaration_list(rule.content, skip_comments=True, skip_whitespace=True):
            if declaration.type == 'declaration' and declaration.name == prop:
                found = {'value': tinycss2.serialize(declaration.value).strip(),
                         'evidence': {'kind': 'installed-css', 'source': source,
                                      'line': declaration.source_line, 'selector': selector, 'property': prop}}
    if found is None:
        raise RuntimeError(f'Missing token source: {name}')
    tokens[name] = found

result = {'meta': {'product': 'WorkBuddy', 'version': version, 'date': '2026-09-27',
                   'sourceSha256': hashlib.sha256(css.encode()).hexdigest(),
                   'note': 'Exact installed CSS declarations; not live computed styles. Conditional motion overrides are documented in ARTIFACTS-RESEARCH.md.'},
          'tokens': tokens}
output = root / 'tokens' / 'workbuddy.artifacts.tokens.json'
output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
print(json.dumps({'tokens': len(tokens), 'output': str(output)}))
