"""Explicit connection constraints and layer settings; never infer a netlist."""
from pathlib import Path
import argparse,json,math,os,shutil
import numpy as np
import ezdxf
from ezdxf.addons import acadctb

COLORS={'Sys_Symbol':5,'Sys_Connection':1,'Sys_SymbolAttribute':7,'Sys_Device':7}
def read(p):return json.loads(Path(p).read_text(encoding='utf-8-sig'))
def write(p,data):Path(p).write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')
def safe_output(source,dest):
    if Path(dest).exists() or Path(source).resolve()==Path(dest).resolve():raise FileExistsError('Output must be a new candidate file')
    Path(dest).parent.mkdir(parents=True,exist_ok=True)

def _ctb_summary(table):
    styles=[table[i] for i in range(1,256)]
    black=sum(1 for s in styles if s.color==(0,0,0))
    object_color=sum(1 for s in styles if s.has_object_color())
    return {'style_count':len(styles),'black_style_count':black,'object_color_style_count':object_color,
            'lineweight_by_object_count':sum(1 for s in styles if s.get_lineweight()==0.0),
            'round_end_count':sum(1 for s in styles if s.end_style==acadctb.END_STYLE_ROUND),
            'round_join_count':sum(1 for s in styles if s.join_style==acadctb.JOIN_STYLE_ROUND),
            'grayscale_count':sum(1 for s in styles if s.grayscale),
            'dithering_count':sum(1 for s in styles if s.dithering)}

def _make_ctb(output, mode, source=None):
    if mode not in {'monochrome','object-color'}: raise ValueError('CTB mode must be monochrome or object-color')
    if source:
        source=Path(source)
        if not source.is_file(): raise FileNotFoundError(f'CTB source not found: {source}')
    if source and source.is_file():
        table=acadctb.load(source)
        source_used=str(source)
    else:
        table=acadctb.new_ctb(); source_used=None
    table.description=('Monochrome output, object lineweight, round joins' if mode=='monochrome'
                       else 'Object color output, object lineweight, round joins')
    for i in range(1,256):
        style=table[i]
        if mode=='monochrome':
            if source_used is None:
                # 0xFF000000 is the legacy AutoCAD true-black encoding used by
                # the stock monochrome.ctb; RGB 0 via the default C2 encoding
                # was ignored by some AutoCAD 2022 profiles.
                style._color=-16777216; style._mode_color=-16777216; style._color_policy=5
            else:
                style.color=(0,0,0) if style.color != (0,0,0) else style.color
            style.grayscale=False
        else:
            style.set_object_color(); style.grayscale=False
        style.set_lineweight(0.0)
        style.end_style=acadctb.END_STYLE_ROUND; style.join_style=acadctb.JOIN_STYLE_ROUND
    table.save(output)
    loaded=acadctb.load(output); summary=_ctb_summary(loaded)
    expected=summary['style_count']==255 and summary['lineweight_by_object_count']==255 and summary['round_end_count']==255 and summary['round_join_count']==255
    if mode=='monochrome': expected=expected and summary['black_style_count']==255
    else: expected=expected and summary['object_color_style_count']==255
    if not expected: raise ValueError(f'CTB verification failed: {summary}')
    return {'mode':mode,'output':str(output),'source':source_used,'verified':True,'summary':summary}
def resolve(doc,anchor):
    e=doc.entitydb[anchor['handle']]
    if anchor['kind']=='line':
        if e.dxftype()!='LINE' or anchor['endpoint'] not in {'start','end'}:raise ValueError(anchor)
        point=np.array(getattr(e.dxf,anchor['endpoint']))
        if abs(point[2])>1e-9:raise ValueError('Only planar XY geometry is supported')
        return point[:2]
    if anchor['kind']=='pin':
        if e.dxftype()!='INSERT':raise ValueError(anchor)
        if len(anchor['local'])!=2:raise ValueError('Pin local coordinates must be XY')
        q=e.matrix44().transform((*anchor['local'],0))
        if abs(q.z)>1e-9:raise ValueError('Only planar XY geometry is supported')
        return np.array([q.x,q.y])
    raise ValueError(anchor)
def check(doc,plan):
    tol=plan.get('tolerance',1e-6);rows=[]
    if not np.isfinite(tol) or tol<=0 or not plan['nodes']:raise ValueError('Nonempty nodes and positive finite tolerance required')
    if len({n['id'] for n in plan['nodes']})!=len(plan['nodes']):raise ValueError('Node IDs must be unique')
    for node in plan['nodes']:
        target=np.array(node['cad']);members=[]
        if target.shape!=(2,) or not np.isfinite(target).all():raise ValueError('Finite 2D target required')
        if len(node['members'])<2:raise ValueError('A joint needs at least two explicit members')
        if len({json.dumps(m,sort_keys=True) for m in node['members']})!=len(node['members']):raise ValueError('Duplicate joint member')
        for member in node['members']:
            q=resolve(doc,member)
            if not np.isfinite(q).all():raise ValueError('Nonfinite geometry')
            error=float(np.linalg.norm(q-target));members.append({'anchor':member,'actual':q.tolist(),'distance':error})
        rows.append({'id':node['id'],'cad':target.tolist(),'max_distance':max(x['distance'] for x in members),'members':members})
    directions=[]
    for item in plan.get('line_directions',[]):
        e=doc.entitydb[item['handle']]
        if e.dxftype()!='LINE':raise ValueError('Direction constraint requires LINE')
        delta=e.dxf.end-e.dxf.start;axis=item['axis'];residual=abs(delta.y) if axis=='H' else abs(delta.x) if axis=='V' else None
        if residual is None:raise ValueError('Direction must be H or V')
        directions.append({'handle':item['handle'],'axis':axis,'residual':residual})
    return {'tolerance':tol,'joint_count':len(rows),'failed_count':sum(r['max_distance']>tol for r in rows)+sum(d['residual']>tol for d in directions),'maximum_distance':max((r['max_distance'] for r in rows),default=0),'rows':rows,'directions':directions,'scope':'Explicit shared-node constraints only; no automatic netlist or image fit certification'}
def fit(source,target,mode):
    x=np.array(source,dtype=float);y=np.array(target,dtype=float)
    if x.shape!=y.shape or x.ndim!=2 or x.shape[1]!=2 or len(x)==0:raise ValueError('Corresponding Nx2 points required')
    if mode not in {'translation','similarity'} or not np.isfinite(x).all() or not np.isfinite(y).all():raise ValueError('Finite points and a supported fit mode required')
    if mode=='translation':s=1.;r=np.eye(2);t=y.mean(0)-x.mean(0)
    else:
        if len(x)<2 or np.linalg.norm(x-x.mean(0))<1e-9:raise ValueError('Two distinct anchors required')
        xx=x-x.mean(0);yy=y-y.mean(0);u,sv,vt=np.linalg.svd(xx.T@yy);d=np.eye(2);d[-1,-1]=np.linalg.det(u@vt);r=u@d@vt;s=float(np.sum(sv*np.diag(d))/np.sum(xx*xx));t=y.mean(0)-s*x.mean(0)@r
        if s<=0:raise ValueError('Invalid scale; review anchors and variant')
    predicted=s*x@r+t
    return {'scale':s,'rotation_degrees':math.degrees(math.atan2(r[0,1],r[0,0])),'translation':t.tolist(),'residuals':np.linalg.norm(predicted-y,axis=1).tolist(),'mirroring_allowed':False}
def main():
    p=argparse.ArgumentParser();sub=p.add_subparsers(dest='op',required=True)
    for op in ['check','connect','layers']:
        a=sub.add_parser(op);a.add_argument('--dxf',required=True);a.add_argument('--plan',required=True);a.add_argument('--report',required=True)
        if op!='check':a.add_argument('--output',required=True)
    a=sub.add_parser('fit');a.add_argument('--plan',required=True);a.add_argument('--report',required=True)
    a=sub.add_parser('ctb');a.add_argument('--output',required=True);a.add_argument('--mode',choices=['monochrome','object-color'],default='monochrome');a.add_argument('--source-ctb',type=Path);a.add_argument('--report',type=Path)
    args=p.parse_args()
    if args.op=='fit':
        plan=read(args.plan);result=fit(plan['source_cad'],plan['target_cad'],plan.get('mode','similarity'));write(args.report,result);print(json.dumps(result));return
    if args.op=='ctb':
        if Path(args.output).exists():raise FileExistsError(args.output)
        result=_make_ctb(args.output,args.mode,args.source_ctb)
        if args.report: write(args.report,result)
        print(json.dumps(result,ensure_ascii=False));return
    doc=ezdxf.readfile(args.dxf);plan=read(args.plan)
    if args.op=='check':
        result=check(doc,plan);write(args.report,result);print(json.dumps({k:v for k,v in result.items() if k!='rows'}))
        if result['failed_count']:raise SystemExit(2)
        return
    safe_output(args.dxf,args.output)
    if args.op=='connect':
        proposals={};limit=plan['max_endpoint_move'];before=check(doc,plan)
        if not np.isfinite(limit) or limit<0:raise ValueError('Finite nonnegative movement limit required')
        for node in plan['nodes']:
            target=np.array(node['cad'])
            for member in node['members']:
                current=resolve(doc,member);distance=float(np.linalg.norm(current-target))
                if member['kind']=='pin':
                    if distance>plan.get('tolerance',1e-6):raise ValueError(f'Fit INSERT first: {node["id"]}; pin residual {distance}')
                    continue
                if distance>limit:raise ValueError(f'Movement {distance} exceeds reviewed limit {limit}')
                key=(member['handle'],member['endpoint'])
                if key in proposals and np.linalg.norm(proposals[key]-target)>1e-9:raise ValueError(f'Conflicting nodes for {key}')
                proposals[key]=target
        for (handle,endpoint),target in proposals.items():setattr(doc.entitydb[handle].dxf,endpoint,(*target,0))
        for handle,endpoint in proposals:
            e=doc.entitydb[handle]
            if (e.dxf.end-e.dxf.start).magnitude<1e-9:raise ValueError('Collapsed line; merge explicitly rather than auto-delete')
        result=check(doc,plan)
        if result['failed_count']:raise ValueError('Updated joint or line direction constraints failed')
        result['before_maximum_distance']=before['maximum_distance'];result['moved_endpoints']=len(proposals)
    else:
        if 'Sys_Connection' not in plan['layers']:raise ValueError('Include Sys_Connection as current layer')
        for name,props in plan['layers'].items():
            if name not in doc.layers:doc.layers.new(name)
            layer=doc.layers.get(name);layer.dxf.color=props.get('color',COLORS.get(name,7));layer.dxf.lineweight=props['lineweight'];layer.dxf.discard('true_color')
        for handle,name in plan['assignments'].items():
            if name not in plan['layers']:raise ValueError(name)
            doc.entitydb[handle].dxf.layer=name
        entities=list(doc.modelspace())
        for name in plan.get('symbol_blocks',[]):
            for e in doc.blocks[name]:
                target='Sys_SymbolAttribute' if e.dxftype() in {'TEXT','MTEXT','ATTDEF'} else '0'
                if target!='0' and target not in doc.layers:raise ValueError('Symbol text needs Sys_SymbolAttribute layer')
                e.dxf.layer=target;entities.append(e)
        for ref in doc.modelspace().query('INSERT'):
            for attr in ref.attribs:
                if 'Sys_SymbolAttribute' not in doc.layers:raise ValueError('Attributes need Sys_SymbolAttribute layer')
                attr.dxf.layer='Sys_SymbolAttribute';entities.append(attr)
        for e in entities:
            e.dxf.color=256;e.dxf.lineweight=-1;e.dxf.linetype='BYLAYER';e.dxf.discard('true_color');e.dxf.discard('color_name')
        doc.header['$LWDISPLAY']=False;doc.header['$CELWEIGHT']=-1;doc.header['$CECOLOR']=256;doc.header['$CELTYPE']='BYLAYER';doc.header['$CLAYER']='Sys_Connection'
        result={'configured_layers':plan['layers'],'object_count':len(entities),'lineweight_display':False,'object_lineweight':'BYLAYER'}
    audit=doc.audit()
    if audit.has_errors or audit.has_fixes:raise ValueError('DXF audit must be reviewed before saving')
    doc.saveas(args.output);write(args.report,result);print(args.output)
if __name__=='__main__':main()
