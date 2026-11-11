"""Export symbols used by a reconstructed CAD scene as McDesign SVG exchange data."""
from __future__ import annotations
from pathlib import Path
import hashlib, json, shutil
from xml.etree import ElementTree as ET

FORMAT = 'McDesign.SymbolSvgExchange'; SCHEMA = '1.0'
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def write(path,value): path.parent.mkdir(parents=True,exist_ok=True); path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()

def validate(root):
    manifests=sorted(Path(root).rglob('manifest.json')); errors=[]; keys={}; variants=0; svgs=set()
    for path in manifests:
        try: m=read(path)
        except Exception as exc: errors.append({'path':str(path.relative_to(root)),'code':'invalid_json','detail':str(exc)}); continue
        if m.get('format')!=FORMAT or m.get('schemaVersion')!=SCHEMA: errors.append({'path':str(path.relative_to(root)),'code':'format_or_version'})
        lib=m.get('sourceLibrary') or {}; key=(str(lib.get('id')),str(m.get('symbolId')))
        if key in keys: errors.append({'path':str(path.relative_to(root)),'code':'duplicate_symbol_key','key':list(key),'other':keys[key]})
        else: keys[key]=path.relative_to(root).as_posix()
        if not isinstance(m.get('variants'),list) or not m['variants']: errors.append({'path':str(path.relative_to(root)),'code':'empty_variants'}); continue
        for v in m['variants']:
            rel=v.get('svgFile'); target=path.parent/rel if isinstance(rel,str) else None
            if not isinstance(rel,str) or Path(rel).name!=rel or target is None or not target.is_file(): errors.append({'path':str(path.relative_to(root)),'code':'missing_or_unsafe_svg','svgFile':rel}); continue
            try:
                rootel=ET.parse(target).getroot()
                if rootel.get('data-symbol-id')!=m.get('symbolId') or rootel.get('data-variant-id')!=v.get('id'): errors.append({'path':str(target.relative_to(root)),'code':'svg_metadata_mismatch'})
                nodes={e.get('data-pin-id'):e for e in rootel.iter() if e.get('data-pin-id')}; pins={str(p.get('id')):p for p in v.get('pins',[])}
                if set(nodes)!=set(pins): errors.append({'path':str(target.relative_to(root)),'code':'pin_id_mismatch'})
                for pid,p in pins.items():
                    n=nodes.get(pid)
                    if n is None: continue
                    try:
                        if abs(float(n.get('data-pin-x'))-float(p['x']))>1e-6 or abs(float(n.get('data-pin-y'))-float(p['y']))>1e-6: errors.append({'path':str(target.relative_to(root)),'code':'pin_coordinate_mismatch','pinId':pid})
                    except Exception: errors.append({'path':str(target.relative_to(root)),'code':'invalid_pin_coordinate','pinId':pid})
            except Exception as exc: errors.append({'path':str(target.relative_to(root)),'code':'invalid_svg','detail':str(exc)})
            variants+=1; svgs.add(target)
    return {'format':FORMAT,'schemaVersion':SCHEMA,'status':'complete' if not errors else 'partial','manifestCount':len(manifests),'variantCount':variants,'svgCount':len(svgs),'businessKeyCount':len(keys),'errors':errors,'scope':'Symbols extracted from reconstructed CAD bindings; no project instances, wires or topology.'}

def describe(symbol_snapshot,bindings):
    """Validate an existing symbol snapshot for exchange without copying it."""
    root=Path(symbol_snapshot).resolve()
    if not root.is_dir(): raise ValueError('Symbol snapshot directory is missing')
    report=validate(root); expected=set()
    for binding in bindings:
        paths={}
        for field in ('manifest','svg'):
            rel=Path(str(binding[field]).replace('\\','/'))
            if rel.parts[:1]!=('symbols',): raise ValueError('Binding must point into the symbols snapshot')
            target=(root/Path(*rel.parts[1:])).resolve()
            if not target.is_relative_to(root) or not target.is_file(): raise ValueError('Invalid symbol binding path')
            if field=='manifest' and target.name!='manifest.json': raise ValueError('Invalid symbol manifest path')
            paths[field]=target
            digest=binding.get(field+'Sha256')
            if digest is not None and sha(target)!=digest:
                report['errors'].append({'path':str(target.relative_to(root)),'code':'binding_hash_mismatch','field':field})
        expected.add(paths['manifest'])
    actual=set(root.rglob('manifest.json'))
    if actual!=expected:
        report['errors'].append({'code':'binding_manifest_coverage','unboundManifests':sorted(p.relative_to(root).as_posix() for p in actual-expected)})
    report.update(status='partial' if report['errors'] else 'complete',extractedSymbolCount=len(expected),sourceBindings=len(bindings))
    return {'directory':str(root),'archive':None,'archiveSha256':None,'sharedWithCadSymbols':True,'validation':report}


def export(symbol_snapshot,bindings,output,archive=False):
    symbol_snapshot=Path(symbol_snapshot).resolve(); output=Path(output).resolve()
    if output.exists(): raise FileExistsError('Use a new SVG exchange output path')
    output.mkdir(parents=True); seen_paths=set(); copied=0
    for binding in bindings:
        rel=Path(str(binding['manifest']).replace('\\','/'))
        if rel.parts[:1]!=('symbols',): raise ValueError('Binding manifest must point into handoff symbols snapshot')
        source=(symbol_snapshot/Path(*rel.parts[1:])).resolve()
        if not source.is_file() or source.name!='manifest.json' or not source.is_relative_to(symbol_snapshot): raise ValueError('Invalid symbol binding manifest path')
        if source in seen_paths: continue
        seen_paths.add(source)
        m=read(source)
        target_dir=output/Path(*rel.parts[1:-1]); target_dir.mkdir(parents=True,exist_ok=True)
        copied+=1; shutil.copy2(source,target_dir/'manifest.json')
        for v in m['variants']:
            svg=source.parent/v['svgFile']
            if not svg.is_file(): raise ValueError('Manifest variant SVG is missing: '+str(svg))
            shutil.copy2(svg,target_dir/svg.name)
    report=validate(output); report.update({'extractedSymbolCount':copied,'sourceBindings':len(bindings)})
    return {'directory':str(output),'archive':None,'archiveSha256':None,'validation':report}

if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser();p.add_argument('--symbols',type=Path,required=True);p.add_argument('--bindings',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args();r=export(a.symbols,read(a.bindings),a.output);print(json.dumps(r,ensure_ascii=False,indent=2));raise SystemExit(0 if r['validation']['status']=='complete' else 2)

