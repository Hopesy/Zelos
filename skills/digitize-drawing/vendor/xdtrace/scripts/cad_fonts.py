"""Preserve native TrueType face identity using verified exchange font assets."""
import base64
import hashlib
import io
from fontTools.ttLib import TTFont


def font_descriptor(font):
    family = font['name'].getBestFamilyName()
    if not family:
        raise ValueError('Font has no family name')
    flags = font['OS/2'].fsSelection
    return {'fontFamily': family, 'fontBold': bool(flags & 32), 'fontItalic': bool(flags & 1)}


def font_bytes(asset):
    payload = base64.b64decode(asset['content'], validate=True)
    if asset['role'] != 'Font' or len(payload) != asset['byteLength'] or hashlib.sha256(payload).hexdigest() != asset['sha256']:
        raise ValueError('Font asset hash, length or role mismatch')
    return payload


def style_font_descriptor(style, assets):
    ref = style.get('fontAssetRef')
    if ref and ref in assets and assets[ref]['originalName'].lower().endswith(('.ttf', '.otf')):
        with TTFont(io.BytesIO(font_bytes(assets[ref]))) as font:
            return font_descriptor(font)
    return {key: style[key] for key in ('fontFamily', 'fontBold', 'fontItalic') if key in style}
