"""Recompute wire coverage and explicit connectivity from MCDESIGN and actual CAD."""
import math
from collections import defaultdict
from shapely.geometry import LineString, Point
from shapely.ops import unary_union
from mcdesign_validate import point

def analyze(data,doc=None,entity_map=None):
    tol=data.get('validationSettings',{}).get('positionTolerance',1e-6)
    issues=[];wires={w['wireId']:w for w in data['wires']};parent={};positions={};stations=defaultdict(dict)
    def issue(code,**details):issues.append({'code':code,**details})
    def make(key):parent.setdefault(key,key);return key
    def root(key):
        make(key)
        while parent[key]!=key:parent[key]=parent[parent[key]];key=parent[key]
        return key
    def union(a,b):
        a,b=root(a),root(b)
        if a!=b:parent[max(a,b)]=min(a,b)
    def station(wid,segment,t):
        w=wires[wid];p=point(w['path'][segment]);q=point(w['path'][segment+1]);position=(p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1]))
        # Segment endpoints shared by adjacent segments of the SAME wire only.
        v=segment+t;key=f'wire:{wid}:{v:.12g}'
        stations[wid][v]=make(key);positions[key]=position;return key
    def attach(a):return station(a['wireId'],a['segmentIndex'],a['parameter'])
    def endpoint_key(e):
        kind=e.get('kind','GraphPin')
        if kind=='Terminal':return 'terminal:'+e['objectId']+':'+e['terminalId']
        if kind=='GraphPin':return 'pin:'+e['objectId']+':'+str(e['graphPinOrder'])
        if kind=='Junction':return 'junction:'+e['junctionId']
        if kind=='ExternalPort':return 'external:'+e['externalPortId']
    segments=[];endpoint_keys={}
    for wid,w in wires.items():
        for i in range(len(w['path'])-1):
            p,q=point(w['path'][i]),point(w['path'][i+1]);station(wid,i,0);station(wid,i,1)
            segments.append((wid,i,LineString([p,q])))
        for end,i,t in [('from',0,0),('to',len(w['path'])-2,1)]:
            node=station(wid,i,t);e=w.get(end)
            if not e:issue('UnspecifiedWireEnd',wireId=wid,end=end);continue
            if e.get('kind')=='Unresolved':issue('UnresolvedWireEnd',wireId=wid,end=end,reason=e['reason'])
            key=endpoint_key(e)
            if key:union(node,key);endpoint_keys[(wid,end)]=key
    # Junction attachments and decisions are separate evidence authorities.
    decisions=[]
    for j in data.get('junctions',[]):
        key=make('junction:'+j['junctionId']);nodes=[attach(a) for a in j['wireAttachments']]
        for node in nodes:union(key,node)
        decisions.append((j['pageId'],point(j['position']),{a['wireId'] for a in j['wireAttachments']},'Connected'))
    for c in data.get('connectionDecisions',[]):
        nodes=[attach(a) for a in c['wireAttachments']];state=c['state']
        if state=='Connected':
            for node in nodes[1:]:union(nodes[0],node)
        elif state=='Partitioned':
            for group in c['groups']:
                for index in group[1:]:union(nodes[group[0]],nodes[index])
        elif state=='Unresolved':issue('UnresolvedIntersection',decisionId=c['decisionId'])
        decisions.append((c['pageId'],point(c['position']),{a['wireId'] for a in c['wireAttachments']},state))
    for o in data['objects']:
        for group in o.get('internalConnections',[]):
            for tid in group[1:]:union('terminal:'+o['objectId']+':'+group[0],'terminal:'+o['objectId']+':'+tid)
        # Unknown device internals do not imply a conductive bridge.
        if o.get('objectType') in ('Connection','ConnectionSymbol') and o.get('internalConnectivityStatus','Unknown')!='Known':
            issue('UnknownConnectorInternals',objectId=o['objectId'])
        # A confirmed terminal mapped to an embedded definition pin is the same
        # physical endpoint when wires use both permitted reference forms.
        # Do not fabricate equivalence for unmatched/unavailable definitions.
        if o.get('symbolBindingMode')=='Embedded':
            for terminal in o.get('terminals',[]):
                if terminal['status']=='Confirmed' and 'graphPinOrder' in terminal:
                    a='terminal:'+o['objectId']+':'+terminal['terminalId']
                    b='pin:'+o['objectId']+':'+str(terminal['graphPinOrder'])
                    if a in parent or b in parent:union(a,b)
    for port in data.get('externalPorts',[]):
        if port.get('crossPageTarget'):union('external:'+port['externalPortId'],'external:'+port['crossPageTarget']['externalPortId'])
    seen=set();intersection_count=0
    for index,(wa,ia,a) in enumerate(segments):
        for wb,ib,b in segments[index+1:]:
            if wires[wa]['pageId']!=wires[wb]['pageId'] or (wa==wb and abs(ia-ib)<=1):continue
            if a.bounds[2]+tol<b.bounds[0] or b.bounds[2]+tol<a.bounds[0] or a.bounds[3]+tol<b.bounds[1] or b.bounds[3]+tol<a.bounds[1]:continue
            hit=a.intersection(b)
            if hit.is_empty:continue
            if hit.geom_type!='Point':
                issue('OverlappingWireSegments',wireIds=[wa,wb],segmentIndices=[ia,ib]);continue
            p=(hit.x,hit.y);sig=(min(wa,wb),max(wa,wb),round(p[0]/tol),round(p[1]/tol))
            if sig in seen:continue
            seen.add(sig);intersection_count+=1
            matching=[d for d in decisions if d[0]==wires[wa]['pageId'] and math.dist(p,d[1])<=tol and {wa,wb}<=d[2]]
            if len({d[3] for d in matching})>1:issue('ConflictingConnectionDecisions',wireIds=[wa,wb],position=p)
            if matching:continue
            ends=[]
            for wid in (wa,wb):
                w=wires[wid];keys=[endpoint_keys.get((wid,n)) for n,i in [('from',0),('to',-1)] if math.dist(p,point(w['path'][i]))<=tol]
                ends.append({root(k) for k in keys if k})
            if not (ends[0]&ends[1]):issue('UndeclaredIntersection',wireIds=[wa,wb],position=p)
    edges=[]
    for wid,nodes in stations.items():
        order=sorted(nodes)
        for start,end in zip(order,order[1:]):
            a,b=nodes[start],nodes[end];edges.append({'wireId':wid,'start':a,'end':b});union(a,b)
    # Validate the supplied semantic wire path against re-read native geometry.
    geometry=[]
    if doc is not None:
        for wid,w in wires.items():
            actual=[]
            for gid in w['graphicElementRefs']:
                for handle in (entity_map or {}).get(gid,[]):
                    e=doc.entitydb.get(handle)
                    if e is None:issue('MissingWireGraphic',wireId=wid,elementId=gid);continue
                    if e.dxftype()=='LINE':actual.append(LineString([(e.dxf.start.x,e.dxf.start.y),(e.dxf.end.x,e.dxf.end.y)]))
                    elif e.dxftype()=='LWPOLYLINE' and not e.closed and not any(p[4] for p in e.get_points('xyseb')):
                        actual.append(LineString(list(e.get_points('xy'))))
                    else:issue('UnsupportedWireGeometry',wireId=wid,entityId=gid,entityType=e.dxftype())
            target=LineString([point(p) for p in w['path']]);distance=target.hausdorff_distance(unary_union(actual)) if actual else math.inf
            passed=distance<=tol
            geometry.append({'wireId':wid,'passed':passed,'maxDistance':distance if math.isfinite(distance) else None})
            if not passed:issue('WireGraphicPathMismatch',wireId=wid)
    nets=defaultdict(list)
    for node in sorted(parent):nets[root(node)].append(node)
    return {'status':'complete' if not issues else 'partial','scope':'Explicit drawing connectivity; no device electrical simulation','wireCount':len(wires),'logicalEdgeCount':len(edges),'intersectionCount':intersection_count,'connectedComponents':sorted(nets.values(),key=lambda x:x[0]),'wireGeometryChecks':geometry,'issues':issues,'logicalEdges':edges}
