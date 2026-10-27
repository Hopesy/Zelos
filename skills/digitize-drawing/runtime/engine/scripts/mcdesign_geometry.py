"""Typed MCDESIGN 2.0 graphics <-> planar native CAD. No DXF tags in exchange JSON."""
from __future__ import annotations
import math
from collections import Counter
import ezdxf
from ezdxf.math import Matrix44, Vec3
from ezdxf import transform as dxf_transform
from mcdesign_validate import IDENTITY, affine, multiply
from cad_symbol_properties import read_properties, write_symbol_properties
from cad_fonts import style_font_descriptor

H_ALIGN=['Left','Center','Right','Aligned','Middle','Fit']
V_ALIGN=['Baseline','Bottom','Middle','Top']

def pt(p): return {'x':float(p[0]),'y':float(p[1])}
def xy(p): return (p['x'],p['y'])
def mid(e): return 'g-'+e.dxf.handle
def did(name): return 'definition:'+name
def near(a,b,tol=1e-8): return abs(a-b)<=tol
def matrix44(m):
    a,b,c,d,x,y=m
    return Matrix44([a,b,0,0,c,d,0,0,0,0,1,0,x,y,0,1])

def encode_style(e):
    d=e.dxf;s={}
    is_layer=e.dxftype()=='LAYER'
    color=d.get('color',7 if is_layer else 256)
    s['colorMode']='ByLayer' if color==256 else 'ByBlock' if color==0 else 'Explicit'
    if s['colorMode']=='Explicit': s['colorIndex']=abs(color)
    if d.hasattr('true_color'):
        s['colorMode']='Explicit';s['color']='#%06X'%d.true_color;s.pop('colorIndex',None)
    lt=d.get('linetype','Continuous' if is_layer else 'BYLAYER')
    s['lineTypeMode']='ByLayer' if lt.upper()=='BYLAYER' else 'ByBlock' if lt.upper()=='BYBLOCK' else 'Explicit'
    if s['lineTypeMode']=='Explicit':s['lineTypeName']=lt
    lw=d.get('lineweight',-3 if is_layer else -1)
    if lw==-3: pass # CAD default belongs to drawing/layer settings.
    else:
        s['lineWeightMode']='ByLayer' if lw==-1 else 'ByBlock' if lw==-2 else 'Explicit'
        if lw>=0:s['lineWeightMm']=lw/100
    if d.is_supported('ltscale'):s['lineTypeScale']=d.get('ltscale',1)
    if d.is_supported('invisible'):s['visible']=not d.get('invisible',0)
    if d.is_supported('transparency') and d.hasattr('transparency'):
        if d.transparency==0x01000000: raise ValueError('ByBlock opacity needs an explicit semantic extension')
        s['opacity']=1-e.transparency
    return s

def style_attributes(g):
    s=g.get('style',{});a={'layer':g.get('layerName','0')}
    mode=s.get('colorMode','ByLayer')
    a['color']=256 if mode=='ByLayer' else 0 if mode=='ByBlock' else s.get('colorIndex',7)
    if mode=='Explicit' and 'color' in s:
        value=s['color']
        if len(value)!=7 or not value.startswith('#'):raise ValueError('Explicit color must be #RRGGBB')
        a['true_color']=int(value[1:],16)
    mode=s.get('lineTypeMode','ByLayer')
    a['linetype']='BYLAYER' if mode=='ByLayer' else 'BYBLOCK' if mode=='ByBlock' else s['lineTypeName']
    mode=s.get('lineWeightMode','ByLayer')
    a['lineweight']=-1 if mode=='ByLayer' else -2 if mode=='ByBlock' else round(s['lineWeightMm']*100)
    if a['lineweight']>=0 and a['lineweight'] not in ezdxf.lldxf.const.VALID_DXF_LINEWEIGHTS:
        raise ValueError('CAD cannot represent lineWeightMm without rounding: '+str(s['lineWeightMm']))
    a['ltscale']=s.get('lineTypeScale',1)
    a['invisible']=0 if s.get('visible',True) else 1
    return a

def assert_planar(e):
    d=e.dxf
    normal=d.get('extrusion',Vec3(0,0,1)) if d.is_supported('extrusion') else Vec3(0,0,1)
    if not normal.isclose(Vec3(0,0,1),abs_tol=1e-10) and not (e.dxftype()=='ELLIPSE' and normal.isclose(Vec3(0,0,-1),abs_tol=1e-10)):
        raise ValueError('Non-positive-Z OCS needs explicit planar normalization: '+mid(e))
    if d.is_supported('thickness') and abs(d.get('thickness',0))>1e-10: raise ValueError('3D thickness is outside this 2D profile')
    for name in ('start','end','center','insert','align_point'):
        if d.hasattr(name) and abs(getattr(d,name).z)>1e-8: raise ValueError('Nonplanar geometry '+mid(e))
    if d.hasattr('elevation') and abs(d.elevation)>1e-8: raise ValueError('Nonzero elevation '+mid(e))

def encode_entity(e,page='P1'):
    assert_planar(e)
    read_properties(e)
    if e.has_extension_dict: raise ValueError('Custom entity data requires a documented typed extension: '+mid(e))
    d=e.dxf;k=e.dxftype()
    g={'elementId':mid(e),'elementType':'','layerName':d.layer,'style':encode_style(e)}
    if page:g['pageId']=page
    if k=='LINE':g.update(elementType='Line',startPoint=pt(d.start),endPoint=pt(d.end))
    elif k in ('CIRCLE','ARC'):
        g.update(elementType='Circle' if k=='CIRCLE' else 'Arc',coordinate=pt(d.center),radius=d.radius)
        if k=='ARC':g.update(startAngle=d.start_angle,endAngle=d.end_angle,sweepDegrees=(d.end_angle-d.start_angle)%360 or 360)
    elif k=='ELLIPSE':
        major=d.major_axis
        if abs(major.z)>1e-8:raise ValueError('Nonplanar ellipse')
        g.update(elementType='Ellipse',coordinate=pt(d.center),radiusX=major.magnitude,radiusY=major.magnitude*d.ratio,rotationDegrees=math.degrees(math.atan2(major.y,major.x)))
        start,end=d.start_param,d.end_param
        if d.extrusion.z<0:start,end=-end,-start
        g.update(startAngle=math.degrees(start),endAngle=math.degrees(end),sweepDegrees=math.degrees((end-start)%(2*math.pi)) or 360)
    elif k=='LWPOLYLINE':
        vertices=list(e.get_points('xyseb'));n=len(vertices) if e.closed else len(vertices)-1
        g.update(elementType='PolyLine',points=[pt(v) for v in vertices],closed=bool(e.closed),bulges=[v[4] for v in vertices[:n]],startWidths=[v[2] for v in vertices[:n]],endWidths=[v[3] for v in vertices[:n]])
        if d.get('const_width',0):g.update(startWidths=[d.const_width]*n,endWidths=[d.const_width]*n)
    elif k in ('SOLID','TRACE'):
        vertices=[getattr(d,'vtx'+str(i)) for i in (0,1,3,2)]
        if vertices[2].isclose(vertices[3]):vertices.pop()
        g.update(elementType='PolyLine',points=[pt(v) for v in vertices],closed=True,fillMode='Solid')
    elif k=='HATCH':
        if not d.solid_fill or len(e.paths.paths)!=1 or d.associative:raise ValueError('Only one non-associative solid polygon boundary is supported')
        path=e.paths.paths[0]
        if not hasattr(path,'vertices') or not path.is_closed or any(v[2] for v in path.vertices):raise ValueError('Filled curved/hole boundaries require an explicit extension')
        g.update(elementType='PolyLine',points=[pt(v) for v in path.vertices],closed=True,fillMode='Solid')
    elif k in ('TEXT','MTEXT','ATTRIB','ATTDEF'):
        if k in ('ATTRIB','ATTDEF'):raise ValueError('Native attribute ownership is not mapped; use typed PropertyText with explicit owner')
        g.update(elementType='Text',coordinate=pt(d.insert),content=e.text if k=='MTEXT' else d.text,height=d.char_height if k=='MTEXT' else d.height,rotationDegrees=e.get_rotation() if k=='MTEXT' else d.get('rotation',0))
        g['style']['textStyleName']=d.style
        if k=='MTEXT':
            if e.has_columns:raise ValueError('MTEXT columns are not supported')
            if d.get('bg_fill',0):raise ValueError('MTEXT background fill requires an explicit extension')
            g.update(textLayout='Multiline',attachmentPoint=d.attachment_point,lineSpacingFactor=d.get('line_spacing_factor',1),lineSpacingStyle=d.get('line_spacing_style',1))
            if d.width:g['columnWidth']=d.width
        else:
            g['style'].update(widthFactor=d.get('width',1),obliqueDegrees=d.get('oblique',0),horizontalAlignment=H_ALIGN[d.get('halign',0)],verticalAlignment=V_ALIGN[d.get('valign',0)],backward=bool(d.get('text_generation_flag',0)&2),upsideDown=bool(d.get('text_generation_flag',0)&4))
            if d.hasattr('align_point'):g['style']['alignmentPoint']=pt(d.align_point)
    elif k=='INSERT':
        if d.get('row_count',1)!=1 or d.get('column_count',1)!=1:raise ValueError('Array INSERT needs explicit expansion')
        if not near(d.get('zscale',1),1):raise ValueError('Non-unit Z scaling is outside 2D profile')
        m=e.matrix44();o=m.transform((0,0,0));u=m.transform((1,0,0))-o;v=m.transform((0,1,0))-o
        g.update(elementType='BlockReference',definitionId=did(d.name),transform=[u.x,u.y,v.x,v.y,o.x,o.y])
    else:raise ValueError('Unsupported native entity '+k+'; export rejected instead of dropping it')
    return g

def encode_document(doc,page='P1'):
    if any(len(l) for l in doc.layouts if l.name!='Model'):raise ValueError('Paper-space entities require separate page mapping')
    graphics=[encode_entity(e,page) for e in doc.modelspace()]
    definitions=[]
    for b in doc.blocks:
        if b.is_any_layout:continue
        if b.block.dxf.flags&12:raise ValueError('Unresolved XREF')
        if not len(b):continue
        definitions.append({'definitionId':did(b.name),'name':b.name,'basePoint':pt(b.base_point),'graphicElements':[encode_entity(e,None) for e in b]})
    groups=[]
    for name,g in doc.groups:
        read_properties(g)
        groups.append({'groupId':'group:'+name,'pageId':page,'name':name,'description':g.dxf.description,'selectable':bool(g.dxf.selectable),'graphicElementRefs':[mid(e) for e in g]})
    resources={'layers':[],'lineTypes':[],'textStyles':[],'drawingSettings':{'lineTypeScale':doc.header.get('$LTSCALE',1),'pointDisplayMode':doc.header.get('$PDMODE',0),'pointSize':doc.header.get('$PDSIZE',0),'lineWeightDisplay':bool(doc.header.get('$LWDISPLAY',0)),'defaultTextHeight':doc.header.get('$TEXTSIZE',2.5)}}
    for l in doc.layers:
        s=encode_style(l);s.pop('visible',None)
        resources['layers'].append({'name':l.dxf.name,'style':s,'off':l.is_off(),'frozen':l.is_frozen(),'locked':l.is_locked(),'plottable':bool(l.dxf.get('plot',1))})
    for l in doc.linetypes:
        if l.pattern_tags.is_complex_type():raise ValueError('Complex text/shape linetype needs an explicit typed definition')
        resources['lineTypes'].append({'name':l.dxf.name,'description':l.dxf.description,'pattern':[t.value for t in l.pattern_tags.tags if t.code==49],'patternUnit':'drawingUnit'})
    for s in doc.styles:
        family,italic,bold=s.get_extended_font_data()
        resources['textStyles'].append({'name':s.dxf.name,'fontFileName':s.dxf.font or 'txt.shx','widthFactor':s.dxf.width,'obliqueDegrees':s.dxf.oblique,'fixedHeight':s.dxf.height,**({'bigFontFileName':s.dxf.bigfont} if s.dxf.bigfont else {}),**({'fontFamily':family,'fontBold':bold,'fontItalic':italic} if family else {})})
    return {'graphicElements':graphics,'graphicDefinitions':definitions,'groups':groups,'resources':resources}

def load_resources(doc,resources,assets=None):
    assets={a['assetId']:a for a in assets or []}
    for l in resources.get('lineTypes',[]):
        if l['name'].upper() in ('BYLAYER','BYBLOCK','CONTINUOUS'):continue
        pattern=l['pattern'];total=sum(abs(x) for x in pattern)
        doc.linetypes.new(l['name'],dxfattribs={'description':l.get('description',''),'pattern':[total,*pattern]})
    for s in resources.get('textStyles',[]):
        values={'font':s.get('fontFileName','txt.shx'),'bigfont':s.get('bigFontFileName',''),'width':s.get('widthFactor',1),'oblique':s.get('obliqueDegrees',0),'height':s.get('fixedHeight',0)}
        if s['name'] in doc.styles:doc.styles.get(s['name']).update_dxf_attribs(values)
        else:doc.styles.new(s['name'],dxfattribs=values)
        face=style_font_descriptor(s,assets)
        if face.get('fontFamily'):
            doc.styles.get(s['name']).set_extended_font_data(face['fontFamily'],bold=face.get('fontBold',False),italic=face.get('fontItalic',False))
    for l in resources.get('layers',[]):
        a=style_attributes({'style':l.get('style',{})});a.pop('layer');a.pop('ltscale');a.pop('invisible')
        if a['color'] in (0,256):a['color']=7
        if a['linetype'].upper() in ('BYLAYER','BYBLOCK'):a['linetype']='Continuous'
        if a['lineweight']<0:a['lineweight']=-3
        a['flags']=(1 if l.get('frozen') else 0)|(4 if l.get('locked') else 0)
        a['plot']=int(l.get('plottable',True))
        if l.get('off'):a['color']=-abs(a['color'])
        if l['name'] in doc.layers:doc.layers.get(l['name']).update_dxf_attribs(a)
        else:doc.layers.new(l['name'],dxfattribs=a)
    d=resources.get('drawingSettings',{})
    for field,key in [('lineTypeScale','$LTSCALE'),('pointDisplayMode','$PDMODE'),('pointSize','$PDSIZE'),('lineWeightDisplay','$LWDISPLAY'),('defaultTextHeight','$TEXTSIZE')]:
        if field in d:doc.header[key]=d[field]

def build_document(package):
    if len(package['pages'])!=1:raise ValueError('This AutoCAD adapter supports exactly one model-space page; package semantics may contain more')
    if package.get('importPolicy',{}).get('geometry','PreserveSource')!='PreserveSource':raise ValueError('NormalizeToLibrary requires a separate reviewed conversion plan')
    doc=ezdxf.new('R2018');doc.header['$INSUNITS']=4 if package['coordinateSystem']['unit']=='mm' else 0
    doc.header['$LWDISPLAY']=False;doc.header['$CELWEIGHT']=-1
    load_resources(doc,package.get('resources',{}),package.get('assets',[]));entities={}
    definitions={d['definitionId']:d for d in package.get('graphicDefinitions',[])}
    names={key:'MCD_'+str(i+1) for i,key in enumerate(definitions)}
    built=set()
    for key,d in definitions.items():
        name=d.get('name',names[key])
        try:
            if name in doc.blocks:raise ValueError()
            doc.blocks.new(name,base_point=xy(d['basePoint']));names[key]=name
        except (ValueError,ezdxf.DXFError):doc.blocks.new(names[key],base_point=xy(d['basePoint']))

    def transformed(entity,m,layout):
        log,clones=dxf_transform.copies([entity],matrix44(m))
        if len(log) or not clones:raise ValueError('Affine transform cannot preserve '+entity.dxftype()+': '+str(list(log)))
        layout.delete_entity(entity)
        for clone in clones:layout.add_entity(clone)
        return clones

    def add(g,layout,stack=()):
        k=g['elementType'];s=g.get('style',{});a=style_attributes(g)
        if a['layer'] not in doc.layers:doc.layers.new(a['layer'])
        if a['linetype'] not in doc.linetypes:raise ValueError('Undefined linetype '+a['linetype'])
        if k=='Line':e=layout.add_line(xy(g['startPoint']),xy(g['endPoint']),dxfattribs=a)
        elif k=='PolyLine':
            if g.get('fillMode')=='Solid':
                if not g['closed'] or any(g.get('bulges',[])):raise ValueError('Filled boundary must be a closed straight polygon')
                e=layout.add_hatch(color=a.pop('color'),dxfattribs=a);e.paths.add_polyline_path([xy(p) for p in g['points']],is_closed=True)
            else:
                rows=[]
                for i,p in enumerate(g['points']):
                    get=lambda field: g.get(field,[])[i] if i<len(g.get(field,[])) else 0
                    rows.append((*xy(p),get('startWidths'),get('endWidths'),get('bulges')))
                e=layout.add_lwpolyline(rows,format='xyseb',close=g['closed'],dxfattribs=a)
        elif k=='Circle':e=layout.add_circle(xy(g['coordinate']),g['radius'],dxfattribs=a)
        elif k=='Arc':
            start,end=g['startAngle'],g['endAngle']
            if g.get('sweepDegrees',1)<0:start,end=end,start
            e=layout.add_arc(xy(g['coordinate']),g['radius'],start,end,dxfattribs=a)
        elif k=='Ellipse':
            angle=math.radians(g['rotationDegrees']);rx,ry=g['radiusX'],g['radiusY']
            start=math.radians(g.get('startAngle',0));end=math.radians(g.get('endAngle',360))
            if g.get('sweepDegrees',1)<0:start,end=end,start
            if ry>rx:rx,ry=ry,rx;angle+=math.pi/2;start-=math.pi/2;end-=math.pi/2
            e=layout.add_ellipse(xy(g['coordinate']),(rx*math.cos(angle),rx*math.sin(angle)),ry/rx,start,end,dxfattribs=a)
        elif k in ('Text','PropertyText'):
            style=s.get('textStyleName','Standard')
            if style not in doc.styles:raise ValueError('Undefined text style '+style)
            a.update(insert=xy(g['coordinate']),style=style,rotation=g.get('rotationDegrees',0))
            if g.get('textLayout')=='Multiline':
                a.update(char_height=g['height'],width=g.get('columnWidth',0),attachment_point=g.get('attachmentPoint',1),line_spacing_factor=g.get('lineSpacingFactor',1),line_spacing_style=g.get('lineSpacingStyle',1))
                e=layout.add_mtext(g['content'],dxfattribs=a)
            else:
                a.update(height=g['height'],width=s.get('widthFactor',1),oblique=s.get('obliqueDegrees',0),halign=H_ALIGN.index(s.get('horizontalAlignment','Left')),valign=V_ALIGN.index(s.get('verticalAlignment','Baseline')),text_generation_flag=(2 if s.get('backward') else 0)|(4 if s.get('upsideDown') else 0))
                if 'alignmentPoint' in s:a['align_point']=xy(s['alignmentPoint'])
                e=layout.add_text(g['content'],dxfattribs=a)
        elif k=='BlockReference':
            key=g['definitionId']
            if key not in definitions:raise ValueError('Missing graphic definition '+key)
            if key in stack:raise ValueError('Cyclic graphic definition')
            d=definitions[key];name=names[key]
            if key not in built:
                for item in d['graphicElements']:add(item,doc.blocks[name],stack+(key,))
                built.add(key)
            m=g['transform'];u=Vec3(m[0],m[1]);v=Vec3(m[2],m[3]);sx=u.magnitude
            det=m[0]*m[3]-m[1]*m[2];sy=det/sx
            if abs(u.dot(v))<=1e-10*u.magnitude*v.magnitude:
                insert=affine(m,xy(d['basePoint']))
                e=layout.add_blockref(name,insert,dxfattribs={**a,'rotation':math.degrees(math.atan2(u.y,u.x)),'xscale':sx,'yscale':sy})
            else:
                # A native INSERT has no shear. Bake only this affine appearance into
                # a derived block, keeping analytic curves and the source business ID.
                sheared=doc.blocks.new_anonymous_block()
                for item in d['graphicElements']:
                    import copy
                    item=copy.deepcopy(item);item['transform']=multiply(m,item.get('transform',IDENTITY));add(item,sheared,stack+(key,))
                e=layout.add_blockref(sheared.name,(0,0),dxfattribs=a)
        else:raise ValueError('Unsupported MCDESIGN element '+k)
        if 'opacity' in s:e.transparency=1-s['opacity']
        result=[e]
        if k!='BlockReference' and 'transform' in g and g['transform']!=IDENTITY:result=transformed(e,g['transform'],layout)
        if g['elementId'] not in entities:entities[g['elementId']]=result
        return result

    for g in package['graphicElements']:add(g,doc.modelspace())
    # Retain unused reusable definitions too; they belong to the package.
    for key,d in definitions.items():
        if key not in built:
            for g in d['graphicElements']:add(g,doc.blocks[names[key]],(key,))
            built.add(key)
    for group in package.get('groups',[]):
        name=group.get('name') or group['groupId']
        members=[e for key in group['graphicElementRefs'] for e in entities[key]]
        if not members:raise ValueError('Empty native GROUP '+name)
        doc.groups.new(name,description=group.get('description',''),selectable=group.get('selectable',True)).set_data(members)
    write_symbol_properties(doc,package,entities)
    audit=doc.audit()
    if audit.has_errors or audit.has_fixes:raise ValueError('Candidate required an audit repair')
    return doc,{key:[e.dxf.handle for e in values] for key,values in entities.items()}

def compare_documents(expected,actual,tolerance=1e-7,entity_map=None,allow_metadata_addition=False):
    """Independent native DXF readback, matched by persistent handles, not counts."""
    failures=[];count=0;property_count=0
    def compare_properties(left,right,identity):
        nonlocal property_count
        a=read_properties(left);b=read_properties(right)
        if a is not None:property_count+=1
        if a!=b and not (allow_metadata_addition and a is None):
            failures.append({**identity,'reason':'symbol properties differ','expected':a,'actual':b})
    def equal(a,b):
        if isinstance(a,(float,int)) and isinstance(b,(float,int)):return abs(a-b)<=tolerance
        if type(a)!=type(b):return False
        if isinstance(a,dict):return a.keys()==b.keys() and all(equal(v,b[k]) for k,v in a.items())
        if isinstance(a,list):return len(a)==len(b) and all(equal(x,y) for x,y in zip(a,b))
        return a==b
    for layout in [expected.modelspace(),*[b for b in expected.blocks if not b.is_any_layout]]:
        for e in layout:
            count+=1
            handles=entity_map.get(mid(e),[]) if entity_map is not None else [e.dxf.handle]
            if len(handles)!=1:failures.append({'handle':e.dxf.handle,'reason':'entity mapping does not preserve one graphic'});continue
            other=actual.entitydb.get(handles[0])
            if other is None:failures.append({'handle':e.dxf.handle,'reason':'missing'});continue
            try:
                compare_properties(e,other,{'handle':e.dxf.handle})
                left=encode_entity(e);right=encode_entity(other)
                right['elementId']=left['elementId']
                # AutoCAD may supply default alignmentPoint for baseline text.
                for item in (left,right):
                    st=item.get('style',{})
                    if item['elementType']=='Text' and st.get('horizontalAlignment','Left')=='Left' and st.get('verticalAlignment','Baseline')=='Baseline':st.pop('alignmentPoint',None)
                if not equal(left,right):failures.append({'handle':e.dxf.handle,'reason':'typed geometry/style changed','expected':left,'actual':right})
            except ValueError as exc:failures.append({'handle':e.dxf.handle,'reason':str(exc)})
    if len(expected.modelspace())!=len(actual.modelspace()):failures.append({'reason':'model-space count differs'})
    if {b.name for b in expected.blocks if not b.is_any_layout}!={b.name for b in actual.blocks if not b.is_any_layout}:
        failures.append({'reason':'block definition names differ'})
    if {name for name,_ in expected.groups}!={name for name,_ in actual.groups}:
        failures.append({'reason':'GROUP names differ'})
    for block in expected.blocks:
        if block.is_any_layout:continue
        other=actual.blocks.get(block.name)
        if other is None or len(block)!=len(other) or not block.base_point.isclose(other.base_point,abs_tol=tolerance):
            failures.append({'block':block.name,'reason':'block base point or member count differs'})
    for name,group in expected.groups:
        other=actual.groups.get(name)
        expected_handles={h for e in group for h in (entity_map.get(mid(e),[]) if entity_map is not None else [e.dxf.handle])}
        if other is None or expected_handles!={e.dxf.handle for e in other}:failures.append({'group':name,'reason':'GROUP membership differs'})
        elif group.dxf.description!=other.dxf.description or group.dxf.selectable!=other.dxf.selectable:failures.append({'group':name,'reason':'GROUP properties differ'})
        if other is not None:compare_properties(group,other,{'group':name})
    left=encode_document(expected)['resources'];right=encode_document(actual)['resources']
    for key in ['layers','textStyles','lineTypes']:
        lookup={x['name']:x for x in right[key]}
        if {x['name'] for x in left[key]}!=set(lookup):failures.append({'resource':key,'reason':'resource names differ'})
        for item in left[key]:
            other=lookup.get(item['name'])
            if allow_metadata_addition and key=='textStyles' and 'fontFamily' not in item and other:
                other={k:v for k,v in other.items() if k not in ('fontFamily','fontBold','fontItalic')}
            if not equal(item,other):failures.append({'resource':key+'/'+item['name'],'reason':'resource differs','expected':item,'actual':lookup.get(item['name'])})
    if not equal(left['drawingSettings'],right['drawingSettings']):failures.append({'reason':'drawing settings differ','expected':left['drawingSettings'],'actual':right['drawingSettings']})
    if expected.header.get('$INSUNITS')!=actual.header.get('$INSUNITS'):failures.append({'reason':'INSUNITS differs'})
    return {'passed':not failures,'entityRecordsChecked':count,'groupCountChecked':len(list(expected.groups)),'symbolPropertyRecordsChecked':property_count,'tolerance':tolerance,'failures':failures}
