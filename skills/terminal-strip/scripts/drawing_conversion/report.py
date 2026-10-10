"""Standalone, offline visual audit of directory conversion results."""
import html
import json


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
    (output/'report.html').write_text('<!doctype html><meta charset="utf-8"><title>图纸目录预检</title>'
        +'<style>body{font:14px system-ui;margin:24px;color:#18212f;background:#f5f7fa}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}article{background:white;padding:12px;border:1px solid #dde1e8;border-radius:8px}img{width:100%;height:250px;object-fit:contain}p{overflow-wrap:anywhere}small{color:#586577}</style>'
        +'<h1>图纸目录预检</h1><p>候选筛选不等于验收标准。原文件保持不变；点击图片查看清晰转换图。</p><p>'
        +html.escape(json.dumps(manifest['summary'],ensure_ascii=False))+'</p><ul>'+errors+'</ul><main>'+''.join(rows)+'</main>',encoding='utf-8')
