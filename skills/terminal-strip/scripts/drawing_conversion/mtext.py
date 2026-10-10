"""Bounded MTEXT decoding and layout, independent of CAD parsing and page policy."""
from dataclasses import dataclass, replace
from functools import lru_cache
import math
import re

from PIL import Image, ImageChops, ImageDraw, ImageFont


@dataclass(frozen=True)
class Style:
    width: float = 1
    height: float = 1
    tracking: float = 1
    underline: bool = False
    overline: bool = False
    strike: bool = False
    elevation: float = 0


@lru_cache(maxsize=256)
def decode(value):
    if len(value) > 8192:
        raise ValueError('CAD 多行文字超出预算')
    style = Style(); stack = []; runs = []; warnings = set(); i = 0
    def emit(text):
        if text:
            runs.append((text, style))
    while i < len(value):
        char = value[i]; i += 1
        if char == '{':
            if len(stack) >= 32: raise ValueError('CAD 文字格式嵌套超出预算')
            stack.append(style)
        elif char == '}':
            if stack: style = stack.pop()
            else: warnings.add('mtext-format-unsupported')
        elif char != '\\':
            emit(char)
        elif i >= len(value):
            emit('\\')
        else:
            command = value[i]; i += 1
            if command in '\\{}': emit(command)
            elif command == 'P': emit('\n')
            elif command == '~': emit('\u00a0')
            elif command == 'U' and re.match(r'\+[0-9a-fA-F]{4}', value[i:]):
                emit(chr(int(value[i+1:i+5], 16))); i += 5
            elif command in 'LlOoKk':
                style = replace(style, **{dict(L='underline', O='overline', K='strike')[command.upper()]: command.isupper()})
            elif command in 'WHThfFcCAQSp':
                end = value.find(';', i)
                if end < 0:
                    warnings.add('mtext-format-unsupported'); emit('\\'+command); continue
                argument = value[i:end]; i = end+1
                if command in 'WHT':
                    try:
                        relative = argument.endswith('x'); number = float(argument.rstrip('x'))
                        if not math.isfinite(number) or not .05 <= number <= 20: raise ValueError()
                        if command == 'H' and not relative:
                            # Absolute heights need the source height; don't pretend to restore them.
                            warnings.add('mtext-format-unsupported')
                        else:
                            number = number*style.height if command == 'H' else number
                            if not .02 <= number <= 40: raise ValueError()
                            style = replace(style, **{{'W':'width','H':'height','T':'tracking'}[command]:number})
                    except ValueError: warnings.add('mtext-format-unsupported')
                elif command in 'fF':
                    # The renderer already declares font substitution for the whole drawing.
                    pass
                elif command in 'cC': pass  # monochrome colour
                elif command == 'A':
                    if argument not in ('0','1','2'): warnings.add('mtext-format-unsupported')
                elif command == 'S':
                    if re.fullmatch(r'[^\^/#]+\^', argument):
                        saved = style; style = replace(style, elevation=.45); emit(argument[:-1]); style = saved
                    else:
                        warnings.add('mtext-format-unsupported'); emit(re.sub(r'[\^#]', '/', argument))
                elif command == 'p' and re.fullmatch(r't(?:z|[\d.,+-]+)', argument):
                    # Tab stop declarations have no visual effect without actual tab characters.
                    if '\t' in value: warnings.add('mtext-format-unsupported')
                else: warnings.add('mtext-format-unsupported')
            else:
                warnings.add('mtext-format-unsupported'); emit('\\'+command)
    if stack: warnings.add('mtext-format-unsupported')
    return tuple(runs), tuple(sorted(warnings))


def plain_text(value):
    return ''.join(text for text, _ in decode(value)[0])


@lru_cache(maxsize=128)
def text_mask(value, font, box_width=0, spacing=1, align=0):
    runs, _ = decode(value)
    face = ImageFont.truetype(font, 64)
    base_top = face.getbbox('国H')[1]
    cap = face.getbbox('国H')[3]-base_top
    if not math.isfinite(box_width) or not math.isfinite(spacing): raise ValueError('CAD 文字尺寸无效')
    limit = box_width*cap if box_width > 0 else float('inf')
    if math.isfinite(limit) and limit > 100000: raise ValueError('CAD 文字宽度超出预算')
    lines = []; line = []; used = 0
    def flush():
        nonlocal line, used
        lines.append((line, used)); line = []; used = 0
        if len(lines) > 128: raise ValueError('CAD 文字行数超出预算')
    # Per-character layout supports Chinese wrapping and restores width/height controls.
    for text, style in runs:
        for char in text:
            if char == '\r': continue
            if char == '\n': flush(); continue
            width = face.getlength(char)*style.width*style.height*style.tracking
            if line and used+width > limit: flush()
            line.append((char, style, width)); used += width
    flush()
    width = max(1, math.ceil(max((n for _, n in lines), default=1)))
    if math.isfinite(limit): width = max(width, math.ceil(limit))
    heights = [max([s.height+s.elevation for _, s, _ in line] or [1])*cap for line, _ in lines]
    advances = [h*max(.25, min(4, spacing))*1.5 for h in heights[:-1]]
    height = max(1, math.ceil(sum(advances)+heights[-1]))
    if width*height > 8_000_000: raise ValueError('CAD 文字贴图超出预算')
    mask = Image.new('L', (width, height)); y = 0
    for n, (line, used) in enumerate(lines):
        x = max(0, (width-used)*align)
        for char, style, advance in line:
            glyph = Image.new('L', (max(1, math.ceil(face.getlength(char))), cap))
            draw = ImageDraw.Draw(glyph); draw.text((0, -base_top), char, font=face, fill=255)
            if style.underline: draw.line((0, cap-1, glyph.width, cap-1), fill=255)
            if style.overline: draw.line((0, 0, glyph.width, 0), fill=255)
            if style.strike: draw.line((0, cap*.5, glyph.width, cap*.5), fill=255)
            scaled = glyph.resize((max(1, round(glyph.width*style.width*style.height)), max(1, round(cap*style.height))), Image.Resampling.BICUBIC)
            position = (round(x), round(y+heights[n]-scaled.height-style.elevation*cap))
            region = (*position, position[0]+scaled.width, position[1]+scaled.height)
            mask.paste(ImageChops.lighter(mask.crop(region), scaled), position)
            x += advance
        if n < len(advances): y += advances[n]
    return mask, width/cap, height/cap
