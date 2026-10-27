"""Normalize export-rounding errors in a COPY of a McDesign SVG library.

No netlist inference: manifest pins are authoritative and never rewritten here.
Large differences and unsupported geometry are reported, not auto-connected.
"""
from pathlib import Path
import argparse,copy,json,math,shutil,xml.etree.ElementTree as ET
import numpy as np
from svgpathtools import parse_path
from scipy.optimize import minimize_scalar
from svg_geometry import (numbers,transform,matrix_text,point,svg_frames,circle_geometry,
                          CIRCLE_REL_TOL,PIN_REPAIR_TOL,PIN_CHECK_TOL)

ET.register_namespace('', 'http://www.w3.org/2000/svg')
def fmt(x): return format(float(x),'.15g')
def poly_points(e): return np.array(numbers(e.get('points'))).reshape(-1,2)
def set_points(e,qs): e.set('points',' '.join(','.join(fmt(x) for x in q) for q in qs))
def tag(e): return e.tag.rsplit('}',1)[-1]

def geometry(root):
    (_,p),items=svg_frames(root); inv=np.linalg.inv(p); result=[]
    for e,m,s in items:
        m=inv@m; t=tag(e)
        if t in ('polyline','polygon'):
            qs=poly_points(e); result.append({'element':e,'matrix':m,'points':np.array([point(m,q) for q in qs]),'style':s})
        elif t=='circle' and float(e.get('r','0'))>0:
            g=circle_geometry(m,[float(e.get('cx','0')),float(e.get('cy','0'))],float(e.get('r')))
            result.append({'element':e,'matrix':m,'circle':g,'style':s})
        elif t=='path':
            try:path=parse_path(e.get('d',''))
            except (ValueError,AssertionError) as exc:
                result.append({'element':e,'matrix':m,'unsupported_path':type(exc).__name__+': '+str(exc),'style':s});continue
            if len(path):result.append({'element':e,'matrix':m,'path':path,'style':s})
    return result

def pin_distance(pin,items):
    q=np.array([pin['x'],pin['y']]);best=math.inf;mode=None
    for g in items:
        if 'points' in g:
            for a,b in zip(g['points'][:-1],g['points'][1:]):
                v=b-a; t=np.clip(np.dot(q-a,v)/np.dot(v,v),0,1) if np.dot(v,v)>1e-24 else 0
                d=float(np.linalg.norm(q-(a+t*v)))
                if d<best:best=d;mode='segment'
        elif 'circle' in g and g['circle']['kind']=='circle':
            c=g['circle']; dist=float(np.linalg.norm(q-c['center']));d=abs(dist-c['radius'])
            if g['style'].get('fill','none')!='none':d=min(d,dist)
            if d<best:best=d;mode='circle'
        elif 'path' in g:
            for seg in g['path']:
                def distance(t):
                    z=seg.point(t);return float(np.linalg.norm(q-point(g['matrix'],[z.real,z.imag])))
                samples=np.linspace(0,1,17);ds=[distance(t) for t in samples];idx=int(np.argmin(ds));d=ds[idx]
                if 0<idx<16 and d<best:
                    fit=minimize_scalar(distance,bounds=(samples[idx-1],samples[idx+1]),method='bounded',options={'xatol':1e-14});d=min(d,float(fit.fun))
                if d<best:best=d;mode='path'
    return best,mode

def write_vertex(g,i,q):
    e=g['element'];qs=poly_points(e);qs[i]=point(np.linalg.inv(g['matrix']),q);set_points(e,qs)

def normalize_svg(path,variant):
    root=ET.fromstring(path.read_bytes())
    row=normalize_svg_tree(root,variant,str(path))
    if row['changed']:path.write_bytes(ET.tostring(root,encoding='utf-8',xml_declaration=True))
    return row

def normalize_svg_tree(root,variant,label='<memory>'):
    """Normalize only the caller-owned XML tree; no temporary files or OS ACLs."""
    (pg,global_p),visible=svg_frames(root)
    p=transform(pg.get('transform'));u,s,vt=np.linalg.svd(p[:2,:2]); rel=float((s[0]-s[-1])/s.mean())
    row={'svg':label,'matrix_relative_difference_before':rel,'matrix_normalized':False,'endpoint_repairs':0,'circle_repairs':0,'segment_repairs':0,'path_endpoint_repairs':0,'hidden_pin_repairs':0,'unresolved':[]}
    lookup={str(pin['id']):pin for pin in variant['pins']}
    for e in pg:
        pin=lookup.get(e.get('data-pin-id'))
        if pin is None:raise ValueError(f'Unknown hidden pin in {label}: {e.attrib}')
        if float(e.get('data-pin-x'))!=pin['x'] or float(e.get('data-pin-y'))!=pin['y']:
            e.set('data-pin-x',fmt(pin['x']));e.set('data-pin-y',fmt(pin['y']))
            for c in e:
                if tag(c)=='circle':c.set('cx',fmt(pin['x']));c.set('cy',fmt(pin['y']))
            row['hidden_pin_repairs']+=1
    # Preserve display geometry and styles; only correct the exporter's local-CAD
    # frame. Large/noninvertible transforms retain their actual semantics.
    # A small relative frame error can still noticeably deform a large circle.
    # Do not normalize that frame if any round primitive is a real ellipse under
    # the same relative AND absolute limits used by the CAD emitter.
    inv_global_p=np.linalg.inv(global_p)
    round_guard=True
    for e,m,_ in visible:
        if tag(e)=='circle' and float(e.get('r','0'))>0:
            if circle_geometry(inv_global_p@m,[float(e.get('cx','0')),float(e.get('cy','0'))],float(e.get('r')))['kind']!='circle':
                round_guard=False
    row['matrix_retained_for_true_ellipse']=not round_guard
    if 1e-12<rel<=CIRCLE_REL_TOL and round_guard:
        p[:2,:2]=(u@vt)*s.mean();pg.set('transform',matrix_text(p));row['matrix_normalized']=True
    items=geometry(root)
    # Move an entire shared vertex cluster together, including polyline interiors.
    for pin in variant['pins']:
        q=np.array([pin['x'],pin['y']]);candidates=[]
        for g in items:
            if 'points' in g:
                for i,a in enumerate(g['points']):
                    d=float(np.linalg.norm(q-a))
                    if d<=PIN_REPAIR_TOL:candidates.append((d,g,i,a))
        if candidates:
            d,g,i,a=min(candidates,key=lambda v:v[0])
            if d>1e-10:
                for h in items:
                    if 'points' in h:
                        for j,b in enumerate(h['points']):
                            if np.linalg.norm(b-a)<=1e-5:write_vertex(h,j,q)
                row['endpoint_repairs']+=1;items=geometry(root)
    for pin in variant['pins']:
        q=np.array([pin['x'],pin['y']])
        for g in items:
            if 'path' not in g:continue
            touched=False
            for seg in g['path']:
                old_chord=abs(seg.end-seg.start);segment_touched=False
                for key in ('start','end'):
                    z=getattr(seg,key);a=point(g['matrix'],[z.real,z.imag]);d=np.linalg.norm(q-a)
                    if 1e-10<d<=PIN_REPAIR_TOL:
                        native=point(np.linalg.inv(g['matrix']),q);setattr(seg,key,complex(*native));touched=True;segment_touched=True
                if segment_touched and hasattr(seg,'radius') and old_chord>1e-12:
                    # A semicircle's radius must track its chord. Keeping the old
                    # radius after moving only its end causes a sqrt-size center
                    # jump (e.g. 0.003 endpoint error -> 0.1 arc bulge).
                    seg.radius*=abs(seg.end-seg.start)/old_chord
            if touched:g['element'].set('d',g['path'].d());row['path_endpoint_repairs']+=1
    items=geometry(root)
    # Correct only circles with actual nearby manifest contacts. Keep true ellipses.
    for g in items:
        if 'circle' not in g or g['circle']['kind']!='circle':continue
        c=np.array(g['circle']['center']);r=g['circle']['radius']
        contacts=[np.array([p['x'],p['y']]) for p in variant['pins'] if abs(np.linalg.norm(np.array([p['x'],p['y']])-c)-r)<=PIN_REPAIR_TOL]
        if not contacts:continue
        newc=c.copy();newr=r
        if len(contacts)==1:newr=float(np.linalg.norm(contacts[0]-newc))
        elif len(contacts)==2:
            mid=(contacts[0]+contacts[1])/2;v=contacts[1]-contacts[0]
            if np.linalg.norm(v)>1e-8:
                newc=c-v*np.dot(c-mid,v)/np.dot(v,v);newr=float(np.linalg.norm(contacts[0]-newc))
        else:
            a=np.array([2*(x-contacts[0]) for x in contacts[1:]]);b=np.array([np.dot(x,x)-np.dot(contacts[0],contacts[0]) for x in contacts[1:]])
            if np.linalg.matrix_rank(a)==2:newc=np.linalg.lstsq(a,b,rcond=None)[0];newr=float(np.linalg.norm(contacts[0]-newc))
        delta=float(np.linalg.norm(c-newc)+abs(newr-r))
        if 1e-10<delta<=PIN_REPAIR_TOL and all(abs(np.linalg.norm(q-newc)-newr)<PIN_CHECK_TOL for q in contacts):
            e=g['element'];iv=np.linalg.inv(g['matrix']);sc=np.linalg.svd(g['matrix'][:2,:2],compute_uv=False)
            if abs(sc[0]-sc[1])/sc.mean()>1e-9:continue
            nativec=point(iv,newc);e.set('cx',fmt(nativec[0]));e.set('cy',fmt(nativec[1]));e.set('r',fmt(newr/sc.mean()))
            # Retain connections of lead endpoints already incident on this circle.
            for h in items:
                if 'points' not in h:continue
                for j,q in enumerate(h['points']):
                    dist=np.linalg.norm(q-c)
                    if dist>1e-9 and abs(dist-r)<=1e-5 and not any(np.linalg.norm(q-z)<PIN_CHECK_TOL for z in contacts):
                        write_vertex(h,j,newc+(q-c)/dist*newr)
            row['circle_repairs']+=1
    items=geometry(root)
    for pin in variant['pins']:
        d,mode=pin_distance(pin,items)
        if d>PIN_CHECK_TOL:row['unresolved'].append({'pin_order':pin['order'],'distance':d,'nearest':mode})
    # Small interior contact offsets: shift a straight H/V edge, with its shared
    # endpoints, to the pin's axis. This preserves a straight edge (no micro-kink).
    for pin in variant['pins']:
        q=np.array([pin['x'],pin['y']]);d,_=pin_distance(pin,items)
        if not PIN_CHECK_TOL<d<=PIN_REPAIR_TOL:continue
        found=False
        for g in items:
            if 'points' not in g:continue
            for a,b in zip(g['points'][:-1],g['points'][1:]):
                v=b-a;axis=1 if abs(v[1])<1e-6 else 0 if abs(v[0])<1e-6 else None
                if axis is None:continue
                other=1-axis
                if min(a[other],b[other])-1e-8<=q[other]<=max(a[other],b[other])+1e-8 and abs(q[axis]-a[axis])<=PIN_REPAIR_TOL:
                    for h in items:
                        if 'points' not in h:continue
                        for j,z in enumerate(h['points']):
                            if min(np.linalg.norm(z-a),np.linalg.norm(z-b))<1e-5:
                                zz=z.copy();zz[axis]=q[axis];write_vertex(h,j,zz)
                    found=True;break
            if found:break
        if found:row['segment_repairs']+=1;items=geometry(root)
    items=geometry(root);row['unresolved']=[]
    row['unsupported_paths']=[{'entity_id':g['element'].get('data-entity-id'),'reason':g['unsupported_path']} for g in items if 'unsupported_path' in g]
    for pin in variant['pins']:
        d,mode=pin_distance(pin,items)
        if d>PIN_CHECK_TOL:row['unresolved'].append({'pin_order':pin['order'],'distance':d,'nearest':mode})
    row['changed']=row['matrix_normalized'] or any(row[k] for k in ('endpoint_repairs','circle_repairs','segment_repairs','path_endpoint_repairs','hidden_pin_repairs'))
    return row

def normalize_library(root):
    rows=[]
    for mp in sorted(root.rglob('manifest.json')):
        m=json.loads(mp.read_text(encoding='utf-8-sig'))
        for v in m['variants']:
            path=mp.parent/v['svgFile'];row=normalize_svg(path,v);row['svg']=path.relative_to(root).as_posix();rows.append(row)
    return rows

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--library',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--report',type=Path,required=True);a=p.parse_args()
    if a.output.exists():raise FileExistsError('Output must be a new candidate library directory')
    shutil.copytree(a.library,a.output);rows=normalize_library(a.output)
    a.report.parent.mkdir(parents=True,exist_ok=True);a.report.write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf8')
    print(json.dumps({'variants':len(rows),'changed':sum(r['changed'] for r in rows),'unresolved_pins':sum(len(r['unresolved']) for r in rows),'report':str(a.report)}))
if __name__=='__main__':main()
