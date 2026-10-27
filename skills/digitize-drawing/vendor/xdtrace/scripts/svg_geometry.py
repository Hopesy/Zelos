"""McDesign coordinate frames and bounded circle recognition tolerances.

All distances are in manifest local CAD units, never SVG viewport pixels.
The SVD check catches shear as well as unequal axis scales and preserves reflection.
"""
import math
import re
import xml.etree.ElementTree as ET
import numpy as np

NUMBER = r'[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?'
CIRCLE_REL_TOL = 0.002
CIRCLE_ABS_TOL = 1e-6
CIRCLE_MAX_DEVIATION = 0.01
PIN_REPAIR_TOL = 0.02
PIN_CHECK_TOL = 1e-6
GRAPHICS = {'polyline','polygon','line','circle','ellipse','path','rect','text'}

def numbers(text):
    return [float(x) for x in re.findall(NUMBER, text or '')]

def transform(text):
    result = np.eye(3)
    if re.sub(r'\w+\s*\([^)]*\)', '', text or '').strip(' ,\t\n\r'):
        raise ValueError(f'Invalid transform: {text}')
    for name, raw in re.findall(r'(\w+)\s*\(([^)]+)\)', text or ''):
        v = numbers(raw); m = np.eye(3)
        if name=='matrix' and len(v)==6:
            a,b,c,d,e,f=v; m=np.array([[a,c,e],[b,d,f],[0,0,1.]])
        elif name=='translate' and len(v) in (1,2): m[:2,2]=[v[0],v[1] if len(v)==2 else 0]
        elif name=='scale' and len(v) in (1,2): m[0,0]=v[0]; m[1,1]=v[-1]
        elif name=='rotate' and len(v) in (1,3):
            a=math.radians(v[0]); m[:2,:2]=[[math.cos(a),-math.sin(a)],[math.sin(a),math.cos(a)]]
            if len(v)==3: m[:2,2]=np.array(v[1:])-m[:2,:2]@v[1:]
        elif name in ('skewX','skewY') and len(v)==1: m[0 if name=='skewX' else 1,1 if name=='skewX' else 0]=math.tan(math.radians(v[0]))
        else: raise ValueError(f'Unsupported transform: {name} {v}')
        result=result@m
    if not np.isfinite(result).all(): raise ValueError('Nonfinite SVG transform')
    return result

def matrix_text(m):
    return 'matrix('+' '.join(format(float(x),'.15g') for x in (m[0,0],m[1,0],m[0,1],m[1,1],m[0,2],m[1,2]))+')'

def point(m,q): return (m@np.array([*q,1.]))[:2]

def circle_geometry(matrix, center, rx, ry=None):
    ry=rx if ry is None else ry
    if min(rx,ry)<=0: raise ValueError('Positive circle/ellipse radii required')
    u,s,_=np.linalg.svd(matrix[:2,:2]@np.diag([rx,ry]))
    if s[-1]<=0: raise ValueError('Singular circle transform')
    radius=float(s.mean()); delta=float((s[0]-s[1])/2)
    ok=(s[0]-s[1] <= CIRCLE_ABS_TOL+CIRCLE_REL_TOL*radius and delta<=CIRCLE_MAX_DEVIATION)
    return {'kind':'circle' if ok else 'ellipse','center':point(matrix,center).tolist(),
            'radius':radius,'major_axis':(u[:,0]*s[0]).tolist(),'ratio':float(s[1]/s[0]),
            'max_radial_deviation':delta,'relative_axis_difference':float((s[0]-s[1])/radius)}

def add_round_entity(layout, matrix, center, rx, ry=None, dxfattribs=None):
    """Emit a native CIRCLE or ELLIPSE; never approximate a round primitive by lines."""
    g=circle_geometry(matrix,center,rx,ry)
    if g['kind']=='circle':
        return layout.add_circle(g['center'],g['radius'],dxfattribs=dxfattribs)
    return layout.add_ellipse(g['center'],g['major_axis'],g['ratio'],dxfattribs=dxfattribs)

def svg_frames(root):
    """Return unique pin frame and visible elements in SVG display coordinates."""
    frames=[];items=[]
    def walk(e,m,style):
        m=m@transform(e.get('transform')); s={**style,**e.attrib}
        s.update(dict(kv.strip().split(':',1) for kv in e.get('style','').split(';') if ':' in kv))
        tag=e.tag.rsplit('}',1)[-1]
        if e.get('data-pin-nodes')=='true':frames.append((e,m));return
        if tag in {'defs','metadata','clipPath'} or s.get('visibility')=='hidden' or s.get('display')=='none':return
        if tag in GRAPHICS:items.append((e,m,s))
        for child in e:walk(child,m,s)
    walk(root,np.eye(3),{})
    if len(frames)!=1: raise ValueError('Expected one McDesign pin frame')
    return frames[0],items
