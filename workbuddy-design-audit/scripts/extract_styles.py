"""Read only installed presentation assets; produce traceable CSS design facts."""
import json, pathlib, struct, re, hashlib
import tinycss2

ROOT = pathlib.Path(__file__).resolve().parents[1]
ASAR = pathlib.Path(r'C:\Program Files\WorkBuddy\resources\app.asar')
f = ASAR.open('rb')
head = struct.unpack('<4I', f.read(16))
tree = json.loads(f.read(head[3]))
base = 8 + head[1]
entries = {}
def walk(node, prefix=''):
    for name, item in node.get('files', {}).items():
        path = prefix + '/' + name
        if 'files' in item: walk(item, path)
        else: entries[path] = item
walk(tree)
def read(path):
    item = entries[path]
    f.seek(base + int(item['offset']))
    return f.read(item['size']).decode('utf-8')
package = json.loads(read('/package.json'))
sources, variables, rules = [], [], []
def parse_rules(nodes, path, context=()):
    for node in nodes:
        if node.type == 'at-rule' and node.content is not None:
            heading = '@' + node.lower_at_keyword + ' ' + tinycss2.serialize(node.prelude).strip()
            if node.lower_at_keyword in ('media','supports','layer','container'):
                parse_rules(tinycss2.parse_rule_list(node.content,skip_whitespace=True,skip_comments=True),path,context+(heading,))
        elif node.type == 'qualified-rule':
            selector = tinycss2.serialize(node.prelude).strip()
            body = tinycss2.serialize(node.content).strip()
            for dec in tinycss2.parse_declaration_list(node.content,skip_whitespace=True,skip_comments=True):
                if dec.type == 'declaration' and dec.name.startswith(('--wb-', '--td-', '--font', '--color', '--radius')):
                    variables.append({'name':dec.name,'value':tinycss2.serialize(dec.value).strip(),'selector':selector,'context':list(context),'source':path})
            if any(k in selector.lower() for k in ['welcome', 'home-', 'composer', 'sidebar', 'new-task', 'input-area', 'scene-tab', 'prompt-input', 'chat-input', 'cr-input-box', 'quick-actions','project-list','settings-layout']):
                rules.append({'selector':selector,'declarations':body,'context':list(context),'source':path})
for path in entries:
    if not path.startswith('/renderer/assets/') or not path.endswith('.css'): continue
    css = read(path)
    sources.append({'path': path, 'size': len(css.encode()), 'sha256': hashlib.sha256(css.encode()).hexdigest()})
    parse_rules(tinycss2.parse_stylesheet(css,skip_whitespace=True,skip_comments=True),path)
(ROOT / 'evidence').mkdir(exist_ok=True)
def write(name, data):
    (ROOT / 'evidence' / name).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
write('style-sources.json', {'product': package.get('name'), 'version': package.get('version'), 'asar': str(ASAR), 'sources': sources})
# Deduplicate repeated shared styles while retaining all source file references.
dedup = {}
for v in variables:
    key = (v['name'], v['value'], v['selector'], tuple(v['context']))
    if key not in dedup: dedup[key] = {**v, 'sources': [v['source']]}; del dedup[key]['source']
    elif v['source'] not in dedup[key]['sources']: dedup[key]['sources'].append(v['source'])
write('css-variable-evidence.json', list(dedup.values()))
write('component-rule-evidence.json', rules)
print(json.dumps({'product':package.get('name'),'version':package.get('version'),'cssAssets':len(sources),'variableDefinitions':len(dedup),'componentRules':len(rules)},ensure_ascii=False))
