import { createRequire } from 'node:module'
import { CadError } from '../contracts.ts'
import type { ShxFonts } from './fonts.ts'
import { singleLineCodes } from './single-line-codes.ts'
const require = createRequire(import.meta.url)
const { AcPdfEntity, AcPdfStyleUtil } = require('@mlightcad/pdf-renderer')
const { AcGeMatrix3d } = require('@mlightcad/data-model')

/** TEXT/ATTRIB are single-line CAD text, not MTEXT paragraphs. All coordinates
 * below are in the entity's OCS; INSERT transforms remain upstream. */
export function renderShxSingleLine(renderer: any, entity: any, fonts: ShxFonts, pdfFonts?: any) {
  const style = entity.getTextStyle()
  if (![0, 2, 4, 6].includes(style.textGenerationFlag ?? 0) || entity.isMTextAttribute)
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '样式镜像标志无效或多行属性未适配')
  const verticalText = !!(style.standardFlag & 4)
  const n = entity.normal
  if (n && (Math.abs(n.x) > 1e-9 || Math.abs(n.y) > 1e-9 || Math.abs(n.z) < 1e-9))
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '单行文字仅支持正负 Z 平面法向')
  const horizontal = entity.horizontalMode ?? 0,
    vertical = entity.verticalMode ?? 0
  // STYLE and entity backward/upside-down bits combine by OR, not XOR.
  // Frozen independent CAD fixtures cover all sixteen combinations.
  const flags = (entity.generationFlag ?? 0) | (style.textGenerationFlag ?? 0)
  if (verticalText && (horizontal !== 0 || vertical !== 0))
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '竖排文字的非默认对齐仍需独立核验')
  if (
    ![0, 1, 2, 3, 4, 5].includes(horizontal) ||
    ![0, 1, 2, 3].includes(vertical) ||
    ![0, 2, 4, 6].includes(flags) ||
    (horizontal >= 3 && vertical !== 0)
  )
    throw new CadError('TEXT_ALIGNMENT', '单行文字对齐或镜像标志无效')
  const base = fonts.get(style.font),
    big = fonts.pair(base, style.bigFont)
  const raw = entity.textString || ''
  const tokens = singleLineCodes(raw)
  if (renderer.xdtraceTextFilter)
    for (const token of tokens)
      if ('text' in token) token.text = renderer.xdtraceTextFilter(token.text, style)
  const text = tokens.map((token) => ('text' in token ? token.text : '')).join('')
  if (/[\r\n\t]/.test(text))
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '单行文字控制字符尚未验证')
  if (tokens.some((token) => 'toggle' in token) && (!base.shx || verticalText))
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', 'TrueType 或竖排单行文字装饰线尚未验证')
  const polylines: { x: number; y: number }[][] = []
  let pen = 0,
    penY = 0,
    width = 0,
    minX = Infinity,
    minY = Infinity,
    maxY = -Infinity
  if (!base.shx) {
    if (verticalText)
      throw new CadError('TEXT_LAYOUT_UNSUPPORTED', 'TrueType 竖排需要明确的竖排字形布局')
    const loaded = pdfFonts?._loaded.get(base.canonical)
    if (!loaded || !pdfFonts.covers(base.canonical, text))
      throw new CadError('FONT_GLYPH_MISSING', '字体未加载或缺字：' + base.canonical)
    const layout = loaded.fk.layout(text),
      scale = loaded.scaleFactor / loaded.fk.unitsPerEm
    let advance = 0
    for (let i = 0; i < layout.glyphs.length; i++) {
      const glyph = layout.glyphs[i],
        pos = layout.positions[i],
        box = glyph.bbox
      if (glyph.path.commands.length) {
        minX = Math.min(minX, (advance + pos.xOffset + box.minX) * scale)
        width = Math.max(width, (advance + pos.xOffset + box.maxX) * scale)
        minY = Math.min(minY, (pos.yOffset + box.minY) * scale)
        maxY = Math.max(maxY, (pos.yOffset + box.maxY) * scale)
      }
      advance += pos.xAdvance
    }
    if (!Number.isFinite(minX)) return renderer.group([])
  } else {
    const active = new Map<'u' | 'o' | 'k', number>()
    const rules: { x: number; y: number }[][] = []
    const close = (kind: 'u' | 'o' | 'k') => {
      const start = active.get(kind)!
      active.delete(kind)
      // Frozen native references cover five cap/descent/advance combinations.
      // Rules follow pen advances (including spaces), not glyph ink extents.
      const y = { u: -0.2, o: 1.2, k: 0.5 }[kind]
      rules.push([
        { x: start - 0.15, y },
        { x: pen - 0.15, y },
      ])
    }
    for (const token of tokens) {
      if ('toggle' in token) {
        if (active.has(token.toggle)) close(token.toggle)
        else active.set(token.toggle, pen)
        continue
      }
      for (const char of token.text) {
        const glyph = fonts.glyph(base, char, big, verticalText)
        const ink = glyph.shape.polylines.filter((p) => p.length >= 2)
        if (!ink.length) minX = Math.min(minX, pen)
        width = verticalText
          ? Math.max(width, pen + glyph.shape.bbox.maxX)
          : pen + (ink.length ? glyph.shape.bbox.maxX : glyph.advance)
        for (const line of ink)
          polylines.push(
            line.map((p) => {
              minX = Math.min(minX, pen + p.x)
              minY = Math.min(minY, penY + p.y)
              maxY = Math.max(maxY, penY + p.y)
              return { x: pen + p.x, y: penY + p.y }
            }),
          )
        pen += glyph.advance
        penY += glyph.shape.lastPoint?.y ?? 0
      }
    }
    for (const kind of active.keys()) close(kind)
    if (rules.length) {
      // Native TEXT alignment includes decoration extents. For decorated blank
      // runs there is no nominal space box; visible glyphs retain trailing-space
      // advances. Zero-length toggle pairs are round-capped dots, not discarded.
      if (!polylines.length) {
        minX = minY = Infinity
        width = maxY = -Infinity
      }
      for (const line of rules)
        for (const p of line) {
          minX = Math.min(minX, p.x)
          width = Math.max(width, p.x)
          minY = Math.min(minY, p.y)
          maxY = Math.max(maxY, p.y)
        }
    }
    polylines.push(...rules)
  }
  if (base.shx && !polylines.length) return renderer.group([])
  let height = entity.height,
    factor = entity.widthFactor ?? 1,
    rotation = entity.rotation ?? 0
  const oblique = entity.oblique ?? 0
  if (
    ![height, factor, rotation, oblique, width].every(Number.isFinite) ||
    height <= 0 ||
    factor <= 0 ||
    Math.abs(oblique) >= (85 * Math.PI) / 180 ||
    (width <= 0 && [3, 5].includes(horizontal))
  )
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '单行文字尺寸或倾斜角度无效')
  const sx = flags & 2 ? -1 : 1,
    sy = flags & 4 ? -1 : 1
  let anchor = entity.position,
    dx = 0,
    dy = 0
  if (horizontal || vertical) {
    if (!entity.hasAlignmentPoint) throw new CadError('TEXT_ALIGNMENT', '文字缺少对齐点')
    const point = entity.alignmentPoint
    if (horizontal === 3 || horizontal === 5) {
      const x = point.x - anchor.x,
        y = point.y - anchor.y,
        distance = Math.hypot(x, y)
      if (!Number.isFinite(distance) || distance <= 1e-9)
        throw new CadError('TEXT_ALIGNMENT', '两点对齐文字的基线长度必须大于零')
      rotation = Math.atan2(y, x) - (sx < 0 ? Math.PI : 0)
      if (horizontal === 3) height = distance / (width * factor)
      else factor = distance / (width * height)
    } else {
      anchor = point
      dx = -width * factor * (horizontal === 2 ? 1 : horizontal === 1 || horizontal === 4 ? 0.5 : 0)
      if (horizontal === 1 || horizontal === 4) dx = (-(minX + width) / 2) * factor
      const descent = base.shx
        ? base.shx.fontData.content.baseDown / base.shx.fontData.content.baseUp
        : (-pdfFonts._loaded.get(base.canonical).fk.descent *
            pdfFonts.scaleFactor(base.canonical)) /
          pdfFonts._loaded.get(base.canonical).fk.unitsPerEm
      dy =
        horizontal === 4
          ? -(minY + maxY) / 2
          : vertical === 1
            ? descent
            : vertical === 2
              ? -0.5
              : vertical === 3
                ? -1
                : 0
    }
  }
  if (![anchor.x, anchor.y, height, factor].every(Number.isFinite))
    throw new CadError('TEXT_ALIGNMENT', '文字位置或计算尺寸无效')
  const c = Math.cos(rotation),
    s = Math.sin(rotation),
    shear = Math.tan(oblique)
  const result = new AcPdfEntity()
  const stroke = AcPdfStyleUtil.strokeStyle(renderer.subEntityTraits, renderer.styleContext)
  if (!base.shx) {
    result.addOp({
      kind: 'text',
      text,
      hex: '',
      font: base.canonical,
      size: pdfFonts.scaleFactor(base.canonical),
      x: 0,
      y: 0,
      angleDeg: 0,
      hScale: 1,
      style: AcPdfStyleUtil.fillStyle(renderer.subEntityTraits, renderer.styleContext),
    })
    result.box.expandByPoint({ x: minX, y: minY })
    result.box.expandByPoint({ x: width, y: maxY })
    result.applyMatrix(
      new AcGeMatrix3d().set(
        c * height * factor * sx,
        (c * shear * sx - s * sy) * height,
        0,
        anchor.x + height * (c * dx * sx - s * dy * sy),
        s * height * factor * sx,
        (s * shear * sx + c * sy) * height,
        0,
        anchor.y + height * (s * dx * sx + c * dy * sy),
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1,
      ),
    )
    result.actualText = text
    if (n?.z < 0) result.applyMatrix(new AcGeMatrix3d().makeScale(-1, 1, 1))
    return renderer.pushEntity(result)
  }
  for (const line of polylines) {
    const points = line.map((p) => {
      // Width scales glyph x only; obliquing is based on the final text height.
      const x = (dx + p.x * factor + p.y * shear) * height * sx,
        y = (dy + p.y) * height * sy
      const point = { x: anchor.x + c * x - s * y, y: anchor.y + s * x + c * y }
      result.box.expandByPoint(point)
      return point
    })
    result.addOp({ kind: 'stroke', points, style: { ...stroke, dashArray: undefined } })
  }
  result.actualText = text
  if (n?.z < 0) result.applyMatrix(new AcGeMatrix3d().makeScale(-1, 1, 1))
  return renderer.pushEntity(result)
}
