import json,pathlib,re
from PIL import Image
from html.parser import HTMLParser

root=pathlib.Path(__file__).resolve().parents[1]
captures=json.loads((root/'page-captures.json').read_text(encoding='utf-8'))
tokens=json.loads((root/'tokens/workbuddy.tokens.json').read_text(encoding='utf-8'))['tokens']
assert len(captures)==50 and len({x['id'] for x in captures})==50
for capture in captures:
    with Image.open(root/capture['file']) as im: im.verify()
assert len(tokens)==168
assert all('var(' not in str(t['value']) for t in tokens.values())
assert all('kind' in t['evidence'] for t in tokens.values())
class Links(HTMLParser):
    def handle_starttag(self,tag,attrs):
        for k,v in attrs:
            if k in ('src','href') and v and not v.startswith(('#','http:','https:','data:')):
                assert (root/v).exists(),v
h=(root/'index.html').read_text(encoding='utf-8')
assert '__AUDIT_DATA__' not in h
Links().feed(h)
for path in root.rglob('*.json'): json.loads(path.read_text(encoding='utf-8'))
# The embedded dataset must also be valid after HTML-safe escaping.
payload=re.search(r'<script id="audit-data" type="application/json">(.*?)</script>',h,re.S).group(1)
embedded=json.loads(payload)
assert len(embedded['captures'])==50
summary={'screenshotsVerified':50,'curatedTokensVerified':168,'relativeHtmlLinks':'pass','jsonParsing':'pass','curatedUnresolvedVars':0,'archiveBytes':sum(p.stat().st_size for p in root.rglob('*') if p.is_file())}
(root/'evidence/file-validation.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary))
