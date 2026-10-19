"""Standalone, offline visual audit of directory conversion results."""
import html
import json
from .readiness import conversion_readiness


def report(output, manifest):
    rows=[]
    labels={'terminal_candidate':'端子图候选','non_terminal':'其他图纸','review_required':'需要核对'}
    for record in manifest['files']:
        for page in record.get('pages',[]):
            prefix=record['artifacts']+'/'; kind=page['screening']['kind']
            rows.append('<article><a href="'+prefix+page['image']+'"><img loading="lazy" src="'+prefix+page['overview']+'"></a>'
                +'<strong>'+labels[kind]+' · '+str(page['page'])+'</strong><p>'+html.escape(record['source_relative_path'])
                +'</p><small>'+html.escape('；'.join(page['screening']['reasons']))+'</small></article>')
    errors=''.join('<li>'+html.escape(r['source_relative_path']+'：'+r.get('error',''))+'</li>' for r in manifest['files'] if r['status']=='failed')
    warnings=[]
    for record in manifest['files']:
        readiness=conversion_readiness(record)
        if not readiness['blockers'] and not readiness['parserDiagnostics'] and not record.get('empty_layouts'): continue
        diagnostics=record.get('parser_warnings',[]) + [
            '未渲染布局：'+str(item.get('layout',item) if isinstance(item,dict) else item)
            for item in record.get('skipped_layouts',[])] + [
            '几何核对为空的布局：'+str(item['name']) for item in record.get('empty_layouts',[])]
        warnings.append('<li><strong>'+html.escape(record['source_relative_path'])+'</strong><p>'
            +html.escape('；'.join(item['message'] for item in readiness['blockers']) or '转换可用；保留解析诊断和空白布局核对记录。')+'</p>'
            +'<details><summary>转换诊断</summary><pre>'+html.escape('\n'.join(diagnostics))+'</pre></details></li>')
    (output/'report.html').write_text('<!doctype html><meta charset="utf-8"><title>图纸目录预检</title>'
        +'<style>body{font:14px system-ui;margin:24px;color:#18212f;background:#f5f7fa}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}article{background:white;padding:12px;border:1px solid #dde1e8;border-radius:8px}img{width:100%;height:250px;object-fit:contain}p{overflow-wrap:anywhere}small{color:#586577}</style>'
        +'<h1>图纸目录预检</h1><p>候选筛选不等于验收标准。原文件保持不变；点击图片查看清晰转换图。</p><p>'
        +html.escape(json.dumps(manifest['summary'],ensure_ascii=False))+'</p><ul>'+errors+'</ul>'
        +('<section><h2>'+('交付前必须核对' if any(conversion_readiness(r)['blockers'] for r in manifest['files']) else '转换诊断记录')+'</h2><ul>'+''.join(warnings)+'</ul></section>' if warnings else '')
        +'<main>'+''.join(rows)+'</main>',encoding='utf-8')
