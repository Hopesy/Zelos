"""Monochrome recognition renderer for the versioned flat CAD scene.

Coordinates remain in CAD space (Y up). Font substitution is explicit; this is
not a plotting/CTB engine. Native text and geometry survive alongside the image.
"""
from functools import lru_cache
import math
import os
from pathlib import Path
import re

from PIL import Image, ImageChops, ImageDraw, ImageFont
from . import mtext
from runtime_support import cad_font


def font_path() -> Path:
    return cad_font()


def clean_text(text):
    text = re.sub(r'%%[uUoO]', '', text)
    for pattern, replacement in [('%%d', '°'), ('%%p', '±'), ('%%c', 'Ø')]:
        text = re.sub(re.escape(pattern), replacement, text, flags=re.I)
    return re.sub(r'\\U\+([0-9A-Fa-f]{4})', lambda m: chr(int(m[1], 16)), text)


@lru_cache(maxsize=128)
def text_mask(text, font):
    face = ImageFont.truetype(font, 64)
    lines = clean_text(text).splitlines() or [' ']
    if len(text) > 8192 or len(lines) > 128:
        raise ValueError('CAD 文字超出渲染预算')
    boxes = [face.getbbox(line or ' ') for line in lines]
    width = max(1, math.ceil(max(face.getlength(line) for line in lines)))
    cap = face.getbbox('国H')[3] - face.getbbox('国H')[1]
    height = cap + round((len(lines)-1)*cap*1.5)
    if width*height > 8_000_000:
        raise ValueError('CAD 文字贴图超出预算')
    mask = Image.new('L', (width, height))
    draw = ImageDraw.Draw(mask)
    for i, (line, box) in enumerate(zip(lines, boxes)):
        draw.text((0, round(i*cap*1.5)-box[1]), line, font=face, fill=255)
    return mask, width/cap, height/cap


def text_geometry(entity, font):
    if entity.get('textFormat') == 'mtext':
        mask, width, height = mtext.text_mask(clean_text(entity['text']), font, entity.get('boxWidth', 0), entity.get('lineSpacing', 1), entity['alignX'])
    else:
        mask, width, height = text_mask(entity['text'], font)
    ox, oy = entity['origin']; ux, uy = entity['u']; vx, vy = entity['v']
    x0 = -entity['alignX']*width; y0 = (1-entity['alignY'])*height
    origin = (ox+ux*x0+vx*y0, oy+uy*x0+vy*y0)
    u = (ux*width, uy*width); v = (-vx*height, -vy*height)
    corners = [origin, (origin[0]+u[0], origin[1]+u[1]),
               (origin[0]+u[0]+v[0], origin[1]+u[1]+v[1]), (origin[0]+v[0], origin[1]+v[1])]
    return mask, origin, u, v, corners


def bounds(points):
    points = list(points)
    if not points or any(not math.isfinite(v) for point in points for v in point):
        raise ValueError('CAD 图元坐标无效或为空')
    xs, ys = zip(*points)
    return [min(xs), min(ys), max(xs), max(ys)]


def entity_bounds(entity, font):
    return bounds(text_geometry(entity, font)[4] if entity['kind'] == 'text' else entity['points'])


def scene_bounds(entities, font):
    boxes = [entity_bounds(e, font) for e in entities]
    if not boxes:
        raise ValueError('CAD 布局没有可显示的图元')
    return bounds(point for b in boxes for point in [(b[0], b[1]), (b[2], b[3])])


def render(entities, box, target: Path, *, max_side=5000, font=None):
    font = str(font or font_path())
    x0, y0, x1, y1 = box
    span = max(x1-x0, y1-y0)
    if span <= 1e-8 or max_side < 256 or max_side > 10000:
        raise ValueError('CAD 渲染尺寸无效')
    margin = span*.012
    scale = max_side/(span+2*margin)
    x0 -= margin; y1 += margin
    width = math.ceil((x1-x0+margin)*scale)
    height = math.ceil((y1-y0+margin)*scale)
    canvas = Image.new('RGB', (width, height), 'white')
    draw = ImageDraw.Draw(canvas)
    def pixel(p): return ((p[0]-x0)*scale, (y1-p[1])*scale)
    native = []
    for entity in entities:
        if entity['kind'] == 'fill':
            contours = [[pixel(p) for p in loop] for loop in entity['contours']]
            box = bounds(p for loop in contours for p in loop)
            left, top = max(0, math.floor(box[0])), max(0, math.floor(box[1]))
            right, bottom = min(width, math.ceil(box[2])+1), min(height, math.ceil(box[3])+1)
            if right <= left or bottom <= top: continue
            fill = Image.new('1', (right-left, bottom-top))
            for loop in contours:
                ring = Image.new('1', fill.size)
                ImageDraw.Draw(ring).polygon([(x-left,y-top) for x,y in loop], fill=1)
                fill = ImageChops.logical_xor(fill, ring)
            canvas.paste((0,0,0), (left,top,right,bottom), fill)
            continue
        if entity['kind'] == 'path':
            points = [pixel(p) for p in entity['points']]
            if len(points) < 2: continue
            if entity['filled']: draw.polygon(points, fill='black')
            else:
                if entity['closed']: points.append(points[0])
                draw.line(points, fill='black', width=max(1, round(max_side/3000)), joint='curve')
            continue
        mask, origin, u, v, corners = text_geometry(entity, font)
        ox, oy = pixel(origin)
        a, b = u[0]*scale/mask.width, -u[1]*scale/mask.width
        c, d = v[0]*scale/mask.height, -v[1]*scale/mask.height
        determinant = a*d-b*c
        if abs(determinant) < 1e-10: continue
        bbox = bounds(pixel(p) for p in corners)
        left, top = max(0, math.floor(bbox[0])-1), max(0, math.floor(bbox[1])-1)
        right, bottom = min(width, math.ceil(bbox[2])+1), min(height, math.ceil(bbox[3])+1)
        if right <= left or bottom <= top: continue
        tx, ty = left-ox, top-oy
        warped = mask.transform((right-left, bottom-top), Image.Transform.AFFINE,
            (d/determinant, -c/determinant, (d*tx-c*ty)/determinant,
             -b/determinant, a/determinant, (-b*tx+a*ty)/determinant), resample=Image.Resampling.BICUBIC)
        canvas.paste((0, 0, 0), (left, top), warped)
        native.append({'text': clean_text(mtext.plain_text(entity['text']) if entity.get('textFormat') == 'mtext' else entity['text']), 'handle': entity['handle'],
                       'polygon': [list(pixel(p)) for p in corners], 'font': entity['font']})
    target.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(target)
    overview = canvas.copy(); overview.thumbnail((1400, 1400))
    overview.save(target.with_name(target.stem+'-overview.png'))
    canvas.close(); overview.close()
    return {'width': width, 'height': height, 'native_text': native,
            'cad_to_pixel': [scale, 0, 0, -scale, -x0*scale, y1*scale]}
