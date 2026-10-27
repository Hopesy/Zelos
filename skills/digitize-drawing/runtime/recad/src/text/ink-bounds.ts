import { CadError } from '../contracts.ts'

type Point = { x: number; y: number }
export type TextInkBounds = (op: any) => Point[][]

/** Additional ink bounds for embedded text. Upstream's nominal 0.75-height
 * layout box can omit capitals, descenders, shear and later MTEXT lines.
 * Follow pdf-renderer 1.7.4 / pdf-lib's actual glyph advances and text matrix;
 * this does not change layout, encoding, or PDF painting. */
export function textInkBounds(fonts: any): TextInkBounds {
  const cache = new WeakMap<object, Point[][]>()
  return (op: any) => {
    const cached = cache.get(op)
    if (cached) return cached
    // Reuse the exact normalized face loaded by the pinned PDF font manager.
    const loaded = fonts._loaded.get(op.font)
    const font = loaded?.fk,
      units = font?.unitsPerEm
    if (!font || !Number.isFinite(units) || units <= 0)
      throw new CadError('FONT_INVALID', '文字范围缺少有效字体：' + op.font)
    const rad = (op.angleDeg * Math.PI) / 180,
      c = Math.cos(rad),
      s = Math.sin(rad)
    const shear = Math.tan(((op.obliqueDeg || 0) * Math.PI) / 180)
    const flip = op.flipX === true ? -1 : 1
    const tracking = op.tracking ?? 1
    const extra = ((tracking - 1) / loaded.scaleFactor) * units
    let pen = 0
    const loops: Point[][] = []
    const place = (x: number, y: number): Point => ({
      x: op.x + (op.size / units) * (x * op.hScale * flip * c + y * (shear * c - s)),
      y: op.y + (op.size / units) * (x * op.hScale * flip * s + y * (shear * s + c)),
    })
    const add = (glyph: any) => {
      const box = glyph.bbox
      if ([box.minX, box.minY, box.maxX, box.maxY].every(Number.isFinite)) {
        const loop = [
          place(pen + box.minX, box.minY),
          place(pen + box.maxX, box.minY),
          place(pen + box.maxX, box.maxY),
          place(pen + box.minX, box.maxY),
        ]
        if (!loop.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)))
          throw new CadError('FONT_INVALID', '文字字形范围无效：' + op.font)
        loops.push(loop)
      } else if (glyph.path.commands.length)
        throw new CadError('FONT_INVALID', '文字字形范围无效：' + op.font)
      if (!Number.isFinite(glyph.advanceWidth))
        throw new CadError('FONT_INVALID', '文字字距无效：' + op.font)
      pen += glyph.advanceWidth
    }
    for (const glyph of font.layout(op.text).glyphs) {
      if (tracking === 1) add(glyph)
      else {
        // Tracking's embedOp encodes each shaped glyph's code points again.
        for (const encoded of font.layout(String.fromCodePoint(...glyph.codePoints)).glyphs)
          add(encoded)
        pen += extra
      }
    }
    cache.set(op, loops)
    return loops
  }
}
