"""Generate an offline audit, a traceable token set and a browsable page index."""
import json, pathlib, re, struct, html, hashlib
import tinycss2

ROOT = pathlib.Path(__file__).resolve().parents[1]
TOK = ROOT / 'tokens'
TOK.mkdir(exist_ok=True)
def dump(path, value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')

captures = json.loads((ROOT/'page-captures.json').read_text(encoding='utf-8'))
evidence = json.loads((ROOT/'evidence/css-variable-evidence.json').read_text(encoding='utf-8'))
source = '/renderer/assets/desktop-sdk-setup-BZcgWjpj.css'
layout_source = '/renderer/assets/ui-docs-viewer-vyeRSI5f.css'
asar = pathlib.Path(r'C:\Program Files\WorkBuddy\resources\app.asar')
with asar.open('rb') as f:
    header = struct.unpack('<4I',f.read(16))
    tree = json.loads(f.read(header[3]))
    item = tree
    for part in source.strip('/').split('/'): item=item['files'][part]
    f.seek(8+header[1]+int(item['offset']))
    css = f.read(item['size']).decode('utf-8')

# Only theme-wide declarations; keep component-local scopes in the evidence archive.
original = {'light':{},'dark':{}}
definitions = {'light':{},'dark':{}}
for rule in tinycss2.parse_stylesheet(css,skip_comments=True,skip_whitespace=True):
    if rule.type!='qualified-rule': continue
    selector=tinycss2.serialize(rule.prelude).strip()
    theme = 'light' if selector==':root' or selector==':root,\nbody[data-vscode-theme-name="IDE Light"]' else None
    if selector.startswith('[data-theme=dark],') and '.settings' not in selector: theme='dark'
    if theme is None: continue
    for dec in tinycss2.parse_declaration_list(rule.content,skip_comments=True,skip_whitespace=True):
        if dec.type=='declaration' and dec.name.startswith('--wb-'):
            val=re.sub(r'\s+',' ',tinycss2.serialize(dec.value).strip())
            original[theme][dec.name]=val
            definitions[theme][dec.name]={'selector':selector,'source':source,'line':dec.source_line,'kind':'installed-css'}

def resolve(value, theme='light', stack=()):
    mapping={**original['light'],**(original['dark'] if theme=='dark' else {})}
    pattern=r'var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)'
    def sub(m):
        n=m.group(1)
        if n in stack: return m.group(0)
        return resolve(mapping[n],theme,stack+(n,)) if n in mapping else (m.group(2) or m.group(0))
    for _ in range(12):
        nxt=re.sub(pattern,sub,value)
        if nxt==value: break
        value=nxt
    return value

dump(TOK/'workbuddy.source-tokens.json',{'meta':{'product':'WorkBuddy','version':'5.6.2','source':source,'sourceSha256':hashlib.sha256(css.encode()).hexdigest(),'scope':'Global declarations in one installed CSS asset, in source order. Not browser computed styles.'},'themes':original,'definitions':definitions})
rawcss='/* Installed CSS theme-wide token reference. Component scopes are in evidence/. */\n:root {\n'
rawcss+=''.join(f'  {k}: {v};\n' for k,v in original['light'].items())+'}\n[data-theme="dark"] {\n'
rawcss+=''.join(f'  {k}: {v};\n' for k,v in original['dark'].items())+'}\n'
(TOK/'workbuddy.source-tokens.css').write_text(rawcss,encoding='utf-8')

tokens={}
def add(name, value, type_, desc, basis, original_name=None, theme=None):
    obj={'value':value,'type':type_,'description':desc,'evidence':basis}
    if original_name: obj['originalName']=original_name
    if theme: obj['theme']=theme
    tokens[name]=obj
def ref(name, original_name, type_, desc, theme='light'):
    m={**original['light'],**(original['dark'] if theme=='dark' else {})}
    assert original_name in m, original_name
    ev=definitions[theme].get(original_name) or definitions['light'][original_name]
    add(name,resolve(m[original_name],theme),type_,desc,ev,original_name,theme)

for theme in ['light','dark']:
    prefix='color.'+theme+'.'
    mappings={'brand':'--wb-palette-brand-8','brand-hover':'--wb-palette-brand-7','brand-active':'--wb-palette-brand-9',
      'sidebar':'--wb-sidebar-bg','border':'--wb-color-border-primary','border-subtle':'--wb-color-border-secondary',
      'text':'--wb-color-text-primary','text-secondary':'--wb-color-text-secondary','text-tertiary':'--wb-color-text-tertiary',
      'text-disabled':'--wb-color-text-disabled','link':'--wb-color-text-link-default','button-primary':'--wb-button-primary-bg',
      'button-primary-hover':'--wb-button-primary-bg-hover','button-secondary':'--wb-button-secondary-bg',
      'scene-track':'--wb-bg-tertiary','scene-active':'--wb-bg-pill-active','success':'--wb-status-success',
      'warning':'--wb-status-warning','error':'--wb-status-error'}
    for name,orig in mappings.items(): ref(prefix+name,orig,'color',name,theme)
    sampled={'light':{'canvas':'#FFFFFF','composer':'#FFFFFF','nav-selected':'#E6E6E6'},'dark':{'canvas':'#141414','composer':'#25262A','nav-selected':'#3A3A3A'}}
    for name,value in sampled[theme].items():
        add(prefix+name,value,'color',name,{'kind':'screenshot-sample','source':'evidence/pixel-samples.json','capture':'01-home-code' if theme=='light' else '46-home-dark'},theme=theme)
    add(prefix+'on-primary','#FFFFFF' if theme=='light' else '#141414','color','主按钮文字；根据观察归纳',{'kind':'reconstructed','capture':'20-schedule-create-dialog' if theme=='light' else '47-settings-general-dark'},theme=theme)

for suffix in ['0','1','2','2-5','3','4','5','6','7','8','9','10','12']:
    ref('space.'+suffix,'--wb-spacing-'+suffix,'dimension','原版间距档位；编号不是 px 倍数')
for suffix in ['none','xs','sm','md','lg','xl','2xl','3xl','4xl','full']:
    ref('radius.'+suffix,'--wb-radius-'+suffix,'dimension','圆角')
for i in range(1,12): ref('font.size-'+str(i),'--wb-font-size-'+str(i),'dimension','字号阶梯')
for i in [400,500,600,700]: ref('font.weight-'+str(i),'--wb-font-weight-'+str(i),'number','字重')
for suffix in ['display','h1','h2','h3','body','body-strong','caption','code']:
    for prop in ['size','line-height','weight']:
        if '--wb-font-'+suffix+'-'+prop in original['light']:
            ref('typography.'+suffix+'.'+prop,'--wb-font-'+suffix+'-'+prop,'number' if prop=='weight' else 'dimension',suffix+' '+prop)
ref('font.code-family','--wb-font-code-family','fontFamily','代码字体栈')
add('font.ui-family','"PingFang SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", "Microsoft YaHei", sans-serif','fontFamily','建议跨平台回退栈；不是已确认的 Windows 最终渲染字体',{'kind':'recommended','basis':'首页标题的原始字体栈加 Windows 回退'})
for suffix in ['sm','ms','md','lg','xl','2xl']: ref('size.control-'+suffix,'--wb-size-control-'+suffix,'dimension','控件高度')
for suffix in ['sm','ms','md','lg','xl']: ref('size.icon-'+suffix,'--wb-icon-size-'+suffix,'dimension','图标盒尺寸')
for suffix in ['input','popup-medium','popup-large','dialog','popover','card-soft']:
    if '--wb-shadow-'+suffix in original['light']: ref('shadow.'+suffix,'--wb-shadow-'+suffix,'shadow','浅色阴影；深色应用需另行校验')
for suffix in ['instant','fast','medium','gentle','slow']:ref('motion.duration-'+suffix,'--wb-motion-duration-'+suffix,'duration','动效时长')
for suffix in ['standard','decelerate','accelerate','emphasized','linear']:ref('motion.easing-'+suffix,'--wb-motion-easing-'+suffix,'cubicBezier','缓动')
for name,orig in [('button.height-sm','--wb-button-height-small'),('button.height-md','--wb-button-height-medium'),('button.height-lg','--wb-button-height-large'),('input.height-sm','--wb-input-height-small'),('input.height-md','--wb-input-height-medium'),('input.height-lg','--wb-input-height-large')]:ref('component.'+name,orig,'dimension',name)

layout={
'sidebar.width':('264px','截图窗口 1200×800 下的展开侧栏宽度','screenshot-measured','01-home-code'),
'titlebar.height':('30px','当前 Windows 顶部原生菜单区高度','screenshot-measured','01-home-code'),
'home.max-width':('848px','首页容器含两侧24px padding的最大宽度','installed-css','.wb-home-page'),
'home.padding-x':('24px','首页容器水平内边距','installed-css','.wb-home-page'),
'home.composer-width-observed':('800px','当前窗口输入模块可见宽度约800px','screenshot-measured','01-home-code'),
'home.title-size':('30px','首页特例标题，不等同于32px display档位','installed-css','.wb-home-header__title'),
'home.title-line-height':('42px','首页标题行高','installed-css','.wb-home-header__title'),
'home.title-weight':('600','首页标题字重','installed-css','.wb-home-header__title'),
'home.title-to-scenes':('16px','标题与场景tabs间距','installed-css','.wb-home-page .wb-home-header'),
'home.scenes-to-chips':('64px','场景tabs底部间距','installed-css','.wb-home-page .wb-scene-tabs'),
'home.scene-track-height':('36px','场景切换背景轨道','installed-css','.wb-scene-tabs'),
'home.scene-height':('32px','场景胶囊高度','installed-css','.wb-scene-tabs__pill'),
'home.scene-padding-x':('12px','场景胶囊水平padding','installed-css','.wb-scene-tabs__pill'),
'home.chip-gap':('8px','场景快捷入口间距','installed-css','.wb-home-composer__chips'),
'home.chip-height':('32px','快捷入口胶囊高度','installed-css','.wb-home-composer__chips .quick-actions__item'),
'home.chips-to-input':('12px','快捷入口与输入模块间距','installed-css','.wb-home-composer'),
'home.composer-radius':('24px','输入模块外层圆角','installed-css','.wb-home-composer__input-slot'),
'home.composer-inner-radius':('22px','输入白卡内层圆角覆盖值','installed-css','.wb-home-composer__input-slot'),
'home.composer-frame-padding':('2px 2px 4px 2px','外层渐变底托padding','installed-css','.wb-home-composer__input-slot'),
'home.editor-height-limit':('252px','可编辑区域max-height','installed-css','.wb-home-composer__input-slot [class*=editable]'),
'home.composer-height-observed':('184px','截图中输入卡含底部环境行约184px，随内容可变','screenshot-measured','01-home-code'),
'home.swap-duration':('420ms','场景切换动画时长','installed-css','--wb-app-swap-duration'),
'home.swap-easing':('cubic-bezier(0.32, 0, 0.24, 1)','场景切换缓动','installed-css','--wb-app-swap-ease'),
'settings.sidebar-width-observed':('216px','设置窗口左侧导航约216px','screenshot-measured','31-settings-general'),
'library.sidebar-width-observed':('276px','资料库二级侧栏约276px','screenshot-measured','22-library-recent'),
}
for name,(value,desc,kind,location) in layout.items():
    typ='dimension'
    if 'weight' in name:typ='number'
    if 'duration' in name:typ='duration'
    if 'easing' in name:typ='cubicBezier'
    add('layout.'+name,value,typ,desc,{'kind':kind,'source':layout_source,'selector':location} if kind=='installed-css' else {'kind':kind,'capture':location,'tolerance':'approximately ±2 logical px'})

meta={'product':'WorkBuddy','version':'5.6.2','observedOn':'2026-09-26','platform':'Windows','mainWindow':'1200×800 logical screenshot px','settingsWindow':'902×680','schema':'workbuddy-design-audit/1','note':'Research-derived tokens, not an official SDK. Every token contains provenance. CSS values are installed declarations; screenshot measurements and reconstruction are labelled separately.'}
dump(TOK/'workbuddy.tokens.json',{'meta':meta,'tokens':tokens})
curated='/* WorkBuddy 5.6.2 research token set. See matching JSON for provenance. */\n:root {\n'
for name,obj in tokens.items():
    if name.startswith('color.dark.'):continue
    cssname=name.replace('color.light.','color.').replace('.','-')
    curated+=f'  --wb-audit-{cssname}: {obj["value"]};\n'
curated+='}\n[data-wb-theme="dark"] {\n'
for name,obj in tokens.items():
    if name.startswith('color.dark.'):curated+=f'  --wb-audit-{name.replace("color.dark.","color.").replace(".","-")}: {obj["value"]};\n'
curated+='}\n'
(TOK/'workbuddy.css').write_text(curated,encoding='utf-8')

groups=[('主页面与输入组件',range(1,6)),('助理、项目与会话',range(6,14)),('能力市场',range(14,18)),('定时任务',range(18,22)),('资料库与集成',range(22,30)),('账户与设置',range(30,45)),('主题、应用与搜索',range(45,51))]
for cap in captures:
    n=int(cap['id'].split('-')[0]);cap['group']=next(g for g,ns in groups if n in ns)
dump(ROOT/'page-captures.json',captures)
catalog='# WorkBuddy 页面目录\n\n本机 v5.6.2，2026-09-26；50 个页面/状态。截图为本地观察证据，不表示已访问所有动态详情或权限后页面。\n\n'
for group,ns in groups:
    catalog+='## '+group+'\n\n'
    for cap in captures:
        if cap['group']!=group:continue
        catalog+=f'### {cap["id"]}\n\n{cap["note"]}。\n\n[打开原图]({cap["file"]})\n\n'
(ROOT/'PAGE-CATALOG.md').write_text(catalog,encoding='utf-8')
dump(ROOT/'evidence/build-summary.json',{'captureCount':len(captures),'curatedTokenCount':len(tokens),'sourceLightTokenCount':len(original['light']),'sourceDarkOverrideCount':len(original['dark']),'sourceAsset':source,'mainVersionVerifiedBy':'About page accessibility text: v5.6.2; package.json and EXE file version: 5.6.2','unresolvedCurated':{n:t['value'] for n,t in tokens.items() if 'var(' in str(t['value'])}})
print(json.dumps({'captures':len(captures),'curatedTokens':len(tokens),'sourceLight':len(original['light']),'sourceDark':len(original['dark'])}))
template=(ROOT/'scripts/index.template.html').read_text(encoding='utf-8')
payload=json.dumps({'captures':captures,'tokens':tokens},ensure_ascii=False).replace('</','<\\/')
(ROOT/'index.html').write_text(template.replace('__AUDIT_DATA__',payload),encoding='utf-8')
