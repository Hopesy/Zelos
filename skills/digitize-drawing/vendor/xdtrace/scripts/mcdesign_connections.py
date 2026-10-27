"""Connection-symbol inventory, candidate coverage and reviewed production gate.

This is a recognition audit, not a new exchange format or a geometry-to-net guess.
Library identity, variant and every pin remain in ordinary MCDESIGN objects.
"""
from pathlib import Path
import argparse,hashlib,json,math,re
from collections import Counter
from shapely.geometry import Point,MultiPoint
from mcdesign_validate import affine,multiply,IDENTITY

FORMAT='MCDESIGN.ConnectionSymbolReview/1'

def digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf8')).hexdigest()

def catalog(library):
    root=Path(library).resolve();result=[]
    for path in sorted(root.rglob('manifest.json')):
        if not path.resolve().is_relative_to(root):raise ValueError('Library manifest escapes snapshot')
        value=json.loads(path.read_text(encoding='utf-8-sig'))
        if value.get('symbolType',{}).get('code')!='ConnectionSymbol':continue
        result.append({'symbolKey':'svg:'+value['sourceLibrary']['name']+':'+value['symbolId'],
            'name':value['name'],'description':value.get('description',''),
            'manifestSha256':hashlib.sha256(path.read_bytes()).hexdigest(),
            'variants':[{'variantId':v['id'],'name':v['name'],
                'pins':[{'order':p['order'],'position':{'x':p['x'],'y':p['y']},
                    'direction':p['direction']['code'],'pinRole':p.get('pinRole',{}).get('code'),
                    'connectToOrders':p.get('connectToOrders',[])} for p in v['pins']]} for v in value['variants']]})
    return sorted(result,key=lambda item:item['symbolKey'])

def connectors(data):
    symbols={s['symbolKey']:s for s in data.get('embeddedSymbolReference',{}).get('symbols',[])}
    return [o for o in data['objects'] if o.get('objectType') in ('Connection','ConnectionSymbol')
        or symbols.get(o.get('matchedSymbolKey'),{}).get('symbolType')=='ConnectionSymbol']

def model_digest(data):
    # Export changes CAD handles and packages bytes; neither changes node identity.
    return digest({'sourceSha256':data.get('source',{}).get('fileHash'),
        'wires':[{k:w[k] for k in ('wireId','pageId','path','from','to') if k in w} for w in data['wires']],
        'junctions':[{k:j[k] for k in ('junctionId','pageId','position','wireAttachments')} for j in data.get('junctions',[])],
        'connectionDecisions':[{k:c[k] for k in ('decisionId','pageId','position','state','wireAttachments','groups') if k in c} for c in data.get('connectionDecisions',[])],
        'connectors':[{k:o[k] for k in ('objectId','objectType','pageId','symbolBindingMode','matchedSymbolKey','matchedVariantKey','placement','terminals','internalConnections','internalConnectivityStatus') if k in o} for o in connectors(data)]})

def candidates(data):
    result={}
    def add(kind,page,position,wire_id=None,junction_id=None):
        q={'x':round(position['x'],6),'y':round(position['y'],6)}
        key=kind+':'+digest([page,q])[:16]
        item=result.setdefault(key,{'candidateId':key,'kind':kind,'pageId':page,'position':q,'wireRefs':[]})
        if wire_id and wire_id not in item['wireRefs']:item['wireRefs'].append(wire_id)
        if junction_id:item['junctionId']=junction_id
    for w in data['wires']:
        for a,b,c in zip(w['path'],w['path'][1:],w['path'][2:]):
            u=(a['x']-b['x'],a['y']-b['y']);v=(c['x']-b['x'],c['y']-b['y'])
            lengths=math.hypot(*u)*math.hypot(*v)
            if lengths and abs(u[0]*v[0]+u[1]*v[1])/lengths<1e-6:add('RightAngleCorner',w['pageId'],b,w['wireId'])
    # Splitting a polyline into two wires must not hide the same corner.
    ends={}
    for w in data['wires']:
        for b,a in ((w['path'][0],w['path'][1]),(w['path'][-1],w['path'][-2])):
            key=(w['pageId'],round(b['x'],6),round(b['y'],6))
            ends.setdefault(key,[]).append((w['wireId'],b,(a['x']-b['x'],a['y']-b['y'])))
    for (page,*_),items in ends.items():
        for i,(wid,b,u) in enumerate(items):
            for other,_,v in items[i+1:]:
                lengths=math.hypot(*u)*math.hypot(*v)
                if wid!=other and lengths and abs(u[0]*v[0]+u[1]*v[1])/lengths<1e-6:
                    add('RightAngleCorner',page,b,wid);add('RightAngleCorner',page,b,other)
    for j in data.get('junctions',[]):
        add('Branch',j['pageId'],j['position'],junction_id=j['junctionId'])
    return sorted(result.values(),key=lambda item:item['candidateId'])

def _footprint(data,obj):
    """Tight convex footprint from actual typed graphics, never object.bounds."""
    elements={g['elementId']:g for g in data['graphicElements']}
    definitions={d['definitionId']:d for d in data.get('graphicDefinitions',[])}
    points=[]
    def visit(g,parent=IDENTITY,stack=()):
        matrix=multiply(parent,g.get('transform',IDENTITY));kind=g['elementType']
        if kind=='BlockReference':
            key=g['definitionId']
            if key in stack:raise ValueError('Cyclic graphic definition')
            for child in definitions[key]['graphicElements']:visit(child,matrix,stack+(key,))
            return
        if kind=='Line':coords=[g['startPoint'],g['endPoint']]
        elif kind=='PolyLine':coords=g['points']
        elif kind in ('Circle','Arc','Ellipse'):
            center=g['coordinate'];rx=g.get('radius',g.get('radiusX'));ry=g.get('radius',g.get('radiusY'))
            angle=math.radians(g.get('rotationDegrees',0));coords=[]
            for i in range(64):
                t=i*2*math.pi/64;x=rx*math.cos(t);y=ry*math.sin(t)
                coords.append({'x':center['x']+x*math.cos(angle)-y*math.sin(angle),'y':center['y']+x*math.sin(angle)+y*math.cos(angle)})
        else:return
        points.extend(affine(matrix,(p['x'],p['y'])) for p in coords)
    for ref in obj['graphicElementRefs']:visit(elements[ref])
    return MultiPoint(points).convex_hull if points else Point().buffer(0)

def review_tolerance(data):
    # Source review has a two-pixel positioning allowance; CAD tolerances do not change.
    matrix=data.get('source',{}).get('sourceToPageMatrix')
    if matrix:return max(math.hypot(matrix[0],matrix[1]),math.hypot(matrix[2],matrix[3]))*2
    return data.get('validationSettings',{}).get('positionTolerance',1e-6)

def verify_review(data,review=None,library=None):
    pending=candidates(data);objects={o['objectId']:o for o in connectors(data)}
    if not pending and not objects and review is None:
        return {'status':'not_applicable','sourceCandidateCount':0,'connectorCount':0,'unmodeledCandidates':[]}
    if review is None:raise ValueError('Missing connection-symbol-review.json: connection symbols require separate recognition and coverage review')
    if review.get('format')!=FORMAT:raise ValueError('Invalid connection-symbol review format')
    if not re.fullmatch('[0-9a-f]{64}',str(review.get('sourceSha256',''))):raise ValueError('Connection-symbol review requires a source SHA-256')
    if review.get('sourceSha256')!=data.get('source',{}).get('fileHash'):
        raise ValueError('Connection-symbol review belongs to a different source image')
    if review.get('finalModelDigest')!=model_digest(data):raise ValueError('Connection-symbol review is stale for current wires/objects')
    if library is not None and review.get('libraryCatalogHash')!=digest(catalog(library)):
        raise ValueError('Connection-symbol review did not use the complete current library snapshot')
    footprints={oid:_footprint(data,o) for oid,o in objects.items()}
    tolerance=review_tolerance(data);seen=set();covered=set();rows=review.get('candidates',[]);exceptions=[]
    if objects and not rows:raise ValueError('Connection-symbol source candidate coverage is empty')
    for row in rows:
        cid=row.get('candidateId')
        if not cid or cid in seen:raise ValueError('Duplicate or missing connection candidate ID')
        seen.add(cid)
        evidence=row.get('evidence',{})
        if not evidence.get('note') or not evidence.get('sourceRegion'):raise ValueError('Connection candidate needs source image evidence '+cid)
        if row.get('decision') in ('WireBend','NonSymbol'):
            if row.get('objectRefs'):raise ValueError('A non-symbol decision cannot reference a symbol '+cid)
            exceptions.append(row);continue
        if row.get('decision')!='Materialized' or not row.get('objectRefs'):
            raise ValueError('Unresolved connection-symbol candidate '+cid)
        point=Point(row['position']['x'],row['position']['y']);matched=False
        for oid in row['objectRefs']:
            obj=objects.get(oid)
            if obj is None or obj['pageId']!=row['pageId']:raise ValueError('Candidate references missing/wrong-page ConnectionSymbol '+str(oid))
            if footprints[oid].distance(point)>tolerance:raise ValueError('Connection candidate is not covered by its actual symbol geometry '+cid)
            matched=True
            covered.add(oid)
        if not matched:raise ValueError('Connection candidate is not covered by its actual symbol geometry '+cid)
    if set(objects)-covered:raise ValueError('Connection symbols lack source review: '+str(sorted(set(objects)-covered)))
    unmodeled=[]
    for item in pending:
        point=Point(item['position']['x'],item['position']['y'])
        symbol=any(o['pageId']==item['pageId'] and footprints[oid].distance(point)<=tolerance for oid,o in objects.items())
        exception=any(r['pageId']==item['pageId'] and r['kind']==item['kind'] and Point(r['position']['x'],r['position']['y']).distance(point)<=tolerance for r in exceptions)
        if not symbol and not exception:unmodeled.append(item)
    if unmodeled:raise ValueError('Unmodeled wire corners/branches remain: '+json.dumps(unmodeled,ensure_ascii=False))
    wire_refs={r for w in data['wires'] for r in w['graphicElementRefs']}
    for oid,obj in objects.items():
        if wire_refs.intersection(obj['graphicElementRefs']):raise ValueError('A connector cannot reuse an entire external wire graphic: '+oid)
    symbols={s['symbolKey']:s['symbolName'] for s in data.get('embeddedSymbolReference',{}).get('symbols',[])}
    return {'status':'passed','sourceCandidateCount':len(rows),'connectorCount':len(objects),
        'countsBySymbol':dict(Counter(symbols.get(o.get('matchedSymbolKey'),'Unmatched') for o in objects.values())), 'reviewedNonSymbolCount':len(exceptions),
        'unknownInternalConnectivity':[oid for oid,o in objects.items() if o.get('internalConnectivityStatus','Unknown')!='Known'],
        'unmodeledCandidates':[],'sourceSha256':review['sourceSha256'],'modelDigest':model_digest(data),
        'scope':'Reviewed source candidates and explicit ConnectionSymbol objects; no image-wide recall claim'}

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--input',type=Path,required=True)
    p.add_argument('--library',type=Path,required=True);p.add_argument('--output',type=Path,required=True)
    a=p.parse_args();data=json.loads(a.input.read_text(encoding='utf-8-sig'))
    result={'format':FORMAT,'sourceSha256':data.get('source',{}).get('fileHash'),
        'libraryCatalogHash':digest(catalog(a.library)),'libraryCandidates':catalog(a.library),
        'finalModelDigest':model_digest(data),'candidates':candidates(data)}
    if a.output.exists():raise FileExistsError(a.output)
    a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
    print(json.dumps({'libraryFamilies':len(result['libraryCandidates']),'sourceCandidates':len(result['candidates']),'status':'review_required'},ensure_ascii=False))
