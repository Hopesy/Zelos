"""Static reference validator for the MCDESIGN 2.0 amendment proposal.

This is not a MCDESIGN importer, renderer, electrical simulator or native CAD verifier.
Requires jsonschema and referencing; all schema references resolve locally.
"""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import math
from collections import Counter
from jsonschema import Draft202012Validator
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[1] / 'assets/mcdesign'
if not ROOT.is_dir():
    # Standalone reference package keeps the same schemas at its package root.
    ROOT = Path(__file__).resolve().parents[3]
CAPABILITIES = {'UnmatchedObjects','InstanceTerminals','TypedWireEndpoints','EmbeddedSymbolReference',
    'AffinePlacement','GraphicDefinitions','Junctions','ConnectionDecisions','UncalibratedCoordinates',
    'InlineAssets','GraphicGroups','ExternalPorts','InternalConnections','FilledPolylines','MultilineText'}

def read(path): return json.loads(Path(path).read_text(encoding='utf-8-sig'))

def make_validator(kind='CadDrawingRecognitionResult'):
    schemas={p.name:read(p) for p in (ROOT/'schemas').glob('*.json')}
    for schema in schemas.values(): Draft202012Validator.check_schema(schema)
    registry=Registry().with_resources((name,Resource.from_contents(s)) for name,s in schemas.items())
    return Draft202012Validator(schemas[kind+'.schema.json'],registry=registry)

def point(p): return (p['x'],p['y'])
def affine(m,p):
    a,b,c,d,tx,ty=m; x,y=p
    return (a*x+c*y+tx,b*x+d*y+ty)
def multiply(a,b):
    # a(b(point))
    return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],
            a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],
            a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]]
IDENTITY=[1,0,0,1,0,0]

def placement_matrix(p):
    if 'matrix' in p: return p['matrix']
    angle=math.radians(p.get('rotationDegrees',0)); scale=p.get('scale',1)
    # New proposal defines mirrored=true as local x -> -x before rotation.
    sx=-scale if p.get('mirrored',False) else scale
    return [sx*math.cos(angle),sx*math.sin(angle),-scale*math.sin(angle),scale*math.cos(angle),p['origin']['x'],p['origin']['y']]

def validate(data, library=None, supported=None):
    kind=data.get('packageType','CadDrawingRecognitionResult')
    kind='CadSymbolRecognitionReference' if kind=='CadSymbolRecognitionReference' else 'CadDrawingRecognitionResult'
    result={'schemaErrors':[],'blockingErrors':[],'nonBlockingIssues':[],
            'scope':'Static schema/reference/transform/endpoint/asset checks only; no MCDESIGN runtime or CAD verification.'}
    for e in make_validator(kind).iter_errors(data):
        result['schemaErrors'].append({'path':'/'+ '/'.join(map(str,e.absolute_path)),'message':e.message})
    if result['schemaErrors']:
        result['canGenerateConversionPlan']=False
        return result
    def fail(code,path,message): result['blockingErrors'].append({'code':code,'path':path,'message':message})
    def warn(code,path,message): result['nonBlockingIssues'].append({'code':code,'path':path,'message':message})
    def unique(items,key,path):
        counter=Counter(x[key] for x in items)
        for value,count in counter.items():
            if count>1: fail('DuplicateId',path,f'{key}={value} appears {count} times')
        return {x[key]:x for x in items}
    def finite_walk(value,path=''):
        if isinstance(value,float) and not math.isfinite(value): fail('NonFiniteNumber',path,'NaN and Infinity are forbidden')
        elif isinstance(value,dict):
            for k,v in value.items(): finite_walk(v,path+'/'+k)
        elif isinstance(value,list):
            for i,v in enumerate(value): finite_walk(v,path+'/'+str(i))
    finite_walk(data)
    tolerance=data.get('validationSettings',{}).get('positionTolerance',1e-6)
    def same(p,q): return math.dist(p,q)<=tolerance
    declared=set(data.get('requiredCapabilities',[]))
    for c in declared-(CAPABILITIES if supported is None else set(supported)):
        fail('UnsupportedRequiredCapability','/requiredCapabilities',c)
    used=set()
    def matrix(m,path):
        linear_norm=max(abs(x) for x in m[:4])
        determinant=m[0]*m[3]-m[1]*m[2]
        if linear_norm==0 or abs(determinant)<=1e-12*linear_norm*linear_norm:
            fail('SingularTransform',path,'Affine transform is singular or numerically unstable')
    def check_reference(package,path):
        symbols=unique(package.get('symbols',[]),'symbolKey',path+'/symbols')
        variant_keys=[]
        for s in symbols.values():
            unique(s['variants'],'variantKey',path+'/'+s['symbolKey'])
            for v in s['variants']:
                variant_keys.append(v['variantKey'])
                unique(v['graphPins'],'order',path+'/'+v['variantKey']+'/graphPins')
                orders={p['order'] for p in v['graphPins']}
                for p in v['graphPins']:
                    for target in p.get('connectToOrders',[]):
                        if target not in orders: fail('UnknownPinOrder',path+'/'+v['variantKey'],str(target))
                flat=[i for group in v.get('internalConnections',[]) for i in group]
                if len(set(flat))!=len(flat) or not set(flat)<=orders: fail('InvalidInternalPinGroups',path+'/'+v['variantKey'],'Duplicate or missing pin order')
        for key,n in Counter(variant_keys).items():
            if n>1: fail('DuplicateVariantKey',path,key)
        return symbols
    if kind=='CadSymbolRecognitionReference':
        check_reference(data,'')
        warn('ReferenceGeometryScope','/','This static reference-package mode checks schema and symbol/pin keys; rendering and consumer matching are separate checks.')
        result['canGenerateConversionPlan']=not result['blockingErrors']
        return result
    pages=unique(data['pages'],'pageId','/pages')
    graphics=unique(data['graphicElements'],'elementId','/graphicElements')
    objects=unique(data['objects'],'objectId','/objects')
    wires=unique(data['wires'],'wireId','/wires')
    unique(data['texts'],'textId','/texts')
    definitions=unique(data.get('graphicDefinitions',[]),'definitionId','/graphicDefinitions')
    groups=unique(data.get('groups',[]),'groupId','/groups')
    junctions=unique(data.get('junctions',[]),'junctionId','/junctions')
    external=unique(data.get('externalPorts',[]),'externalPortId','/externalPorts')
    assets=unique(data.get('assets',[]),'assetId','/assets')
    unique(data.get('connectionDecisions',[]),'decisionId','/connectionDecisions')
    embedded=check_reference(data.get('embeddedSymbolReference',{}),'/embeddedSymbolReference')
    library_symbols=check_reference(library,'/referenceLibrary') if library else {}
    if embedded: used.add('EmbeddedSymbolReference')
    if definitions: used.add('GraphicDefinitions')
    if groups: used.add('GraphicGroups')
    if junctions: used.add('Junctions')
    if external: used.add('ExternalPorts')
    if data.get('connectionDecisions'): used.add('ConnectionDecisions')
    if data['coordinateSystem']['unit']=='drawingUnit' and data['coordinateSystem']['scaleStatus']=='Uncalibrated': used.add('UncalibratedCoordinates')

    def page_check(item,path):
        if item.get('pageId') not in pages: fail('MissingPage',path,str(item.get('pageId')))
    def graphic_refs(item,path,page_id=None):
        for eid in item.get('graphicElementRefs',[]):
            if eid not in graphics: fail('MissingGraphicElement',path,eid)
            elif page_id and graphics[eid]['pageId']!=page_id: fail('CrossPageGraphicReference',path,eid)
    def evidence_check(e,path):
        graphic_refs(e,path)
        for aid in e.get('assetRefs',[]):
            if aid not in assets: fail('MissingAsset',path,aid)
    global_ids=list(graphics)
    for definition in definitions.values():
        global_ids += [e['elementId'] for e in definition['graphicElements']]
    for s in embedded.values():
        for v in s['variants']: global_ids += [e['elementId'] for e in v['graphicElements']]
    for eid,count in Counter(global_ids).items():
        if count>1: fail('DuplicateGraphicIdAcrossScopes','/graphicElements',eid)
    def element_check(e,path,definition_space=False):
        if not definition_space: page_check(e,path)
        if 'transform' in e:
            matrix(e['transform'],path+'/transform')
            if e['elementType']!='BlockReference': used.add('AffinePlacement')
        if e['elementType']=='Line' and same(point(e['startPoint']),point(e['endPoint'])):
            fail('ZeroLengthLine',path,'Line endpoints coincide within tolerance')
        if e['elementType']=='BlockReference' and e['definitionId'] not in definitions:
            fail('MissingGraphicDefinition',path,e['definitionId'])
        if e.get('fillMode') == 'Solid':
            used.add('FilledPolylines')
            if e['elementType'] != 'PolyLine' or not e.get('closed') or any(e.get('bulges', [])):
                fail('UnsupportedFilledBoundary',path,'Solid fill requires a closed straight polygon')
        if e.get('textLayout') == 'Multiline': used.add('MultilineText')
        if 'sweepDegrees' in e:
            sweep=e['sweepDegrees']
            if sweep==0 or abs(sweep)>360: fail('InvalidCurveSweep',path,'sweepDegrees must be nonzero and at most 360 degrees in magnitude')
            elif 'startAngle' in e and 'endAngle' in e:
                residual=(e['startAngle']+sweep-e['endAngle']+180)%360-180
                if abs(residual)>1e-8: fail('CurveSweepMismatch',path,'Angles and sweepDegrees disagree')
        if e['elementType']=='PolyLine':
            count=len(e['points']) if e['closed'] else len(e['points'])-1
            for field in ['bulges','startWidths','endWidths']:
                if field in e and len(e[field])!=count: fail('PolyLineSegmentCount',path+'/'+field,str(count))
    for e in graphics.values(): element_check(e,'/graphicElements/'+e['elementId'])
    for definition in definitions.values():
        for e in definition['graphicElements']: element_check(e,'/graphicDefinitions/'+definition['definitionId'],True)
    def visit_definition(did,stack):
        if did in stack: fail('CyclicGraphicDefinition','/graphicDefinitions',' -> '.join(stack+[did])); return
        if did not in definitions: return
        for e in definitions[did]['graphicElements']:
            if e['elementType']=='BlockReference': visit_definition(e['definitionId'],stack+[did])
    for did in definitions: visit_definition(did,[])
    for group in groups.values(): page_check(group,'/groups'); graphic_refs(group,'/groups',group['pageId'])
    terminal_maps={}
    variant_by_object={}
    for o in objects.values():
        path='/objects/'+o['objectId']; page_check(o,path); graphic_refs(o,path,o['pageId'])
        lo=point(o['bounds']['min']); hi=point(o['bounds']['max'])
        if lo[0]>hi[0] or lo[1]>hi[1]: fail('InvalidBounds',path,'min must not exceed max')
        if o['symbolBindingMode']=='Unmatched': used.add('UnmatchedObjects')
        if o.get('groupRef') and o['groupRef'] not in groups: fail('MissingGroup',path,o['groupRef'])
        if o.get('appearanceVariantKey'):
            if not any(v['variantKey']==o['appearanceVariantKey'] for s in embedded.values() for v in s['variants']):
                fail('MissingAppearanceVariant',path,o['appearanceVariantKey'])
        if 'matrix' in o['placement']:
            used.add('AffinePlacement'); matrix(o['placement']['matrix'],path+'/placement/matrix')
            if not same(point(o['placement']['origin']),tuple(o['placement']['matrix'][4:6])):
                fail('PlacementOriginMismatch',path,'origin must equal matrix translation for insertion-relative coordinates')
        pool=embedded if o['symbolBindingMode']=='Embedded' else library_symbols
        variant=None; symbol=None
        if o['symbolBindingMode']!='Unmatched':
            symbol=pool.get(o['matchedSymbolKey'])
            if symbol: variant=next((v for v in symbol['variants'] if v['variantKey']==o['matchedVariantKey']),None)
            if variant is None:
                if o['symbolBindingMode']=='Embedded': fail('MissingEmbeddedSymbolOrVariant',path,o['matchedVariantKey'])
                else: warn('LibraryMatchPending',path,'Library symbol/variant not resolved; preserve graphics and defer business materialization')
        variant_by_object[o['objectId']]=variant
        terminals=unique(o.get('terminals',[]),'terminalId',path+'/terminals')
        terminal_maps[o['objectId']]=terminals
        if symbol and symbol.get('symbolType')=='ConnectionSymbol':
            if o.get('objectType') not in ('ConnectionSymbol','Connection'):
                fail('ConnectionSymbolObjectType',path,'Connection definitions require a connection object')
            if variant:
                orders=[t.get('graphPinOrder') for t in terminals.values()]
                expected=[p['order'] for p in variant['graphPins']]
                if len(orders)!=len(expected) or set(orders)!=set(expected):
                    fail('IncompleteConnectionPins',path,'Preserve every GraphPin.Order, including coincident pins; do not merge by position')
        if o.get('objectType') in ('ConnectionSymbol','Connection'):
            wire_graphics={ref for w in wires.values() for ref in w['graphicElementRefs']}
            if wire_graphics.intersection(o['graphicElementRefs']):
                fail('ConnectionWireGraphicOverlap',path,'Connection symbols require independent graphics, not ownership of a whole external wire')
        if terminals: used.add('InstanceTerminals')
        for t in terminals.values():
            if 'evidence' in t: evidence_check(t['evidence'],path+'/terminals/'+t['terminalId'])
            if t['basis']=='Definition' and o['symbolBindingMode']=='Unmatched':
                fail('UnmatchedDefinitionTerminal',path,'An unmatched object cannot assert an unavailable definition pin')
            if 'graphPinOrder' in t and variant:
                pins=[p for p in variant['graphPins'] if p['order']==t['graphPinOrder']]
                if not pins: fail('MissingGraphPinOrder',path,str(t['graphPinOrder']))
                elif not same(affine(placement_matrix(o['placement']),point(pins[0]['position'])),point(t['position'])):
                    fail('TerminalTransformMismatch',path,t['terminalId'])
        for candidate in o.get('graphPinCandidates',[]):
            if 'terminalId' in candidate and candidate['terminalId'] not in terminals: fail('MissingCandidateTerminal',path,candidate['terminalId'])
            if 'graphPinOrder' in candidate and variant and candidate['graphPinOrder'] not in {p['order'] for p in variant['graphPins']}:
                fail('MissingCandidatePinOrder',path,str(candidate['graphPinOrder']))
        flat=[tid for group in o.get('internalConnections',[]) for tid in group]
        if flat:
            used.add('InternalConnections')
            if len(flat)!=len(set(flat)) or not set(flat)<=set(terminals): fail('InvalidInternalTerminalGroups',path,'Groups must reference distinct existing terminals')
            if o.get('internalConnectivityStatus') not in ['Known','Partial']: fail('UnknownInternalConnectivity',path,'Explicit groups require Known or Partial')
        if o.get('internalConnectivityStatus')=='Known' and set(flat)!=set(terminals):
            fail('IncompleteKnownInternalConnectivity',path,'Known internal groups must cover every terminal, including isolated singleton groups')

    def endpoint_target(e,page_id,path,confirmed=True):
        kind=e.get('kind','GraphPin')
        if kind!='GraphPin': used.add('TypedWireEndpoints')
        if kind in ['GraphPin','Terminal']:
            o=objects.get(e['objectId'])
            if not o: fail('MissingEndpointObject',path,e['objectId']); return None
            if o['pageId']!=page_id: fail('CrossPageEndpoint',path,e['objectId'])
            if kind=='Terminal':
                t=terminal_maps[o['objectId']].get(e['terminalId'])
                if not t: fail('MissingEndpointTerminal',path,e['terminalId']); return None
                if confirmed and t['status']!='Confirmed': fail('CandidateTerminalUsedAsConfirmed',path,e['terminalId'])
                return point(t['position'])
            v=variant_by_object.get(o['objectId'])
            if not v:
                warn('EndpointPinPending',path,'GraphPin endpoint cannot be positioned without its definition'); return None
            pin=next((p for p in v['graphPins'] if p['order']==e['graphPinOrder']),None)
            if not pin: fail('MissingEndpointPinOrder',path,str(e['graphPinOrder'])); return None
            return affine(placement_matrix(o['placement']),point(pin['position']))
        if kind in ['Junction','ExternalPort']:
            table=junctions if kind=='Junction' else external
            key=e['junctionId'] if kind=='Junction' else e['externalPortId']
            target=table.get(key)
            if not target: fail('MissingEndpointTarget',path,key); return None
            if target['pageId']!=page_id: fail('CrossPageEndpoint',path,key)
            return point(target['position'])
        return point(e['position'])
    for w in wires.values():
        path='/wires/'+w['wireId']; page_check(w,path); graphic_refs(w,path,w['pageId'])
        for i in range(len(w['path'])-1):
            if same(point(w['path'][i]),point(w['path'][i+1])): fail('ZeroLengthWireSegment',path,str(i))
        for name,index in [('from',0),('to',-1)]:
            if name in w:
                target=endpoint_target(w[name],w['pageId'],path+'/'+name)
                if target is not None and not same(target,point(w['path'][index])):
                    fail('EndpointPositionMismatch',path+'/'+name,'from=path[0], to=path[-1]; no automatic snapping')
        for candidate in w.get('endpointCandidates',[]): endpoint_target(candidate['target'],w['pageId'],path+'/endpointCandidates',False)

    def attachments(item,path):
        page_check(item,path)
        seen=set()
        for a in item['wireAttachments']:
            sig=(a['wireId'],a['segmentIndex'],a['parameter'])
            if sig in seen: fail('DuplicateWireAttachment',path,str(sig))
            seen.add(sig)
            wire=wires.get(a['wireId'])
            if not wire: fail('MissingAttachmentWire',path,a['wireId']); continue
            if wire['pageId']!=item['pageId']: fail('CrossPageAttachment',path,a['wireId'])
            i=a['segmentIndex']
            if i>=len(wire['path'])-1: fail('InvalidSegmentIndex',path,str(i)); continue
            p=point(wire['path'][i]); q=point(wire['path'][i+1]); t=a['parameter']
            interpolated=(p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1]))
            if item.get('state')!='Unresolved' and not same(interpolated,point(item['position'])):
                fail('AttachmentPositionMismatch',path,a['wireId'])
        if 'evidence' in item: evidence_check(item['evidence'],path+'/evidence')
    for j in junctions.values(): attachments(j,'/junctions/'+j['junctionId'])
    for c in data.get('connectionDecisions',[]):
        path='/connectionDecisions/'+c['decisionId']; attachments(c,path)
        if c['state']=='Partitioned':
            flat=[i for group in c['groups'] for i in group]
            if sorted(flat)!=list(range(len(c['wireAttachments']))): fail('InvalidConnectionPartition',path,'groups must partition every attachment exactly once')
    for port in external.values():
        page_check(port,'/externalPorts')
        target=port.get('crossPageTarget')
        if target and (target['externalPortId'] not in external or external[target['externalPortId']]['pageId']!=target['pageId']):
            fail('MissingCrossPagePort','/externalPorts',str(target))
    for text in data['texts']:
        path='/texts/'+text['textId']; page_check(text,path); graphic_refs(text,path,text['pageId'])
        for oid in text.get('ownerObjectCandidates',[])+([text['ownerObjectId']] if 'ownerObjectId' in text else []):
            if oid not in objects: fail('MissingTextOwner',path,oid)
            elif objects[oid]['pageId']!=text['pageId']: fail('CrossPageTextOwner',path,oid)
    for issue in data.get('issues',[]):
        graphic_refs(issue,'/issues')
        for key,table in [('objectRefs',objects),('wireRefs',wires),('assetRefs',assets)]:
            for value in issue.get(key,[]):
                if value not in table: fail('MissingIssueReference','/issues/'+key,value)
    for aid,asset in assets.items():
        if asset['encoding']=='external':
            warn('ExternalAssetNotLoaded','/assets/'+aid,'Resolve and verify the declared resource before import'); continue
        used.add('InlineAssets')
        try: payload=base64.b64decode(asset['content'],validate=True) if asset['encoding']=='base64' else asset['content'].encode('utf-8')
        except Exception as exc: fail('AssetDecodeFailure','/assets/'+aid,str(exc)); continue
        if len(payload)!=asset['byteLength']: fail('AssetLengthMismatch','/assets/'+aid,str(len(payload)))
        if hashlib.sha256(payload).hexdigest()!=asset['sha256']: fail('AssetHashMismatch','/assets/'+aid,'SHA-256 differs')
    def asset_refs_walk(value,path=''):
        if isinstance(value,dict):
            for k,v in value.items():
                if k in ['extensions','content']: continue
                if (k=='assetRef' or k.endswith('AssetRef')) and isinstance(v,str) and v not in assets: fail('MissingAsset',path+'/'+k,v)
                asset_refs_walk(v,path+'/'+k)
        elif isinstance(value,list):
            for i,v in enumerate(value): asset_refs_walk(v,path+'/'+str(i))
    asset_refs_walk(data)
    for c in used-declared: fail('UndeclaredRequiredCapability','/requiredCapabilities',c)
    # Reports make the limitations explicit: this checker is intentionally not a CAD renderer.
    result['usedCapabilities']=sorted(used)
    result['canGenerateConversionPlan']=not result['blockingErrors']
    result['nativeVerification']='NotEvaluated'
    return result

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('input')
    parser.add_argument('--reference')
    parser.add_argument('--output')
    args=parser.parse_args()
    outcome=validate(read(args.input),read(args.reference) if args.reference else None)
    serialized=json.dumps(outcome,ensure_ascii=False,indent=2)
    if args.output: Path(args.output).write_text(serialized+'\n',encoding='utf-8')
    print(serialized)
    raise SystemExit(0 if outcome['canGenerateConversionPlan'] else 2)
