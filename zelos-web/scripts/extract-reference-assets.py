"""Copy only presentation assets from the locally installed reference app.
No application JavaScript, account data, or service configuration is copied.
"""
import json, struct, pathlib, hashlib
root=pathlib.Path(__file__).resolve().parents[1]
out=root/'public'/'assets'
out.mkdir(parents=True,exist_ok=True)
prefixes=('logo-workbuddy','creator-avatar','assistant-avatar','default-account','default-miao','mascot-new','robot-','header-cat','header-icon','header-','card-hero','banner-bg','card1-','card2-','card3-','claw-','cloud-assistant','genie-home-empty','inspiration-fallback','landing-hero','page-bg','preview-','QQ-','ima-','lexiang-','logo-qq','qq-email','tencent-docs','tencent-meeting','wechat-','wecom-','wxwork-','lark-','dingtalk-','empty-','qrcode-workbuddy','workbuddy-logo')
manifest={}
with open(r'C:\Program Files\WorkBuddy\resources\app.asar','rb') as f:
    h=struct.unpack('<4I',f.read(16));tree=json.loads(f.read(h[3]));base=8+h[1]
    assets=tree['files']['renderer']['files']['assets']['files']
    for name,entry in assets.items():
        if name.startswith(prefixes) and name.endswith(('.svg','.png','.webp','.jpg')) and 'offset' in entry:
            f.seek(base+int(entry['offset']));data=f.read(entry['size']);(out/name).write_bytes(data)
            manifest[name]={'source':'WorkBuddy v5.6.2 / renderer/assets/'+name,'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data)}
(out/'provenance.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
print(f'Copied {len(manifest)} local presentation assets ({sum(x["bytes"] for x in manifest.values()):,} bytes).')
