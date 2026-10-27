import { createRequire } from 'node:module'
import { CadError } from '../contracts.ts'
import { ShxFonts, type FontResource } from './fonts.ts'
import { layoutMText } from './AcPdfTextLayout.ts'
import { renderShxSingleLine } from './single-line.ts'
const require = createRequire(import.meta.url)
const { AcPdfEntity, AcPdfStyleUtil } = require('@mlightcad/pdf-renderer')
const { AcGeMatrix3d } = require('@mlightcad/data-model')

/** Synchronous collection is essential for nested INSERT/ATTRIB and text masks. */
export function renderShxText(
  renderer: any,
  data: any,
  style: any,
  fonts: ShxFonts,
  pdfFonts: any,
) {
  if (
    style.standardFlag & 4 ||
    data.drawingDirection === 3 ||
    data.drawingDirection === 2 ||
    data.widthFactor < 0 ||
    /\\[fF]@/.test(data.text) ||
    /\\p[^;]*q[jd]/.test(data.text)
  )
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '暂未验证竖排、反向或分散对齐的 SHX 文字')
  const n = data.normal
  if (n && (Math.abs(n.x) > 1e-9 || Math.abs(n.y) > 1e-9 || n.z < 0))
    throw new CadError('TEXT_LAYOUT_UNSUPPORTED', 'SHX 文字仅支持 +Z 平面法向')
  const base = fonts.get(style.font)
  const big = fonts.pair(base, style.bigFont)
  const fontFor = (name?: string) => (name ? fonts.get(name) : base)
  const bigFor = (font: FontResource) => (font === base ? big : fonts.pair(font))
  const measure = (text: string, size: number, name?: string) => {
    const font = fontFor(name)
    if (font.shx)
      return [...text].reduce(
        (width, ch) => width + fonts.glyph(font, ch, bigFor(font)).advance * size,
        0,
      )
    if (!pdfFonts.covers(font.canonical, text))
      throw new CadError('FONT_GLYPH_MISSING', '内嵌字体缺字：' + font.canonical)
    const width = pdfFonts.widthOfText(font.canonical, text, size)
    if (!Number.isFinite(width)) throw new CadError('FONT_INVALID', '字体无法计算文字宽度')
    return width
  }
  const metrics = base.shx?.fontData.content
  // Layout retains upstream wrapping/formatting; SHX cap height is exactly 1.
  const layout = layoutMText({
    data,
    filterText: renderer.xdtraceTextFilter
      ? (text, font) => renderer.xdtraceTextFilter(text, style, font, data)
      : undefined,
    measure,
    styleWidthFactor: style.widthFactor,
    ascentRatio: 1,
    descentRatio: metrics ? metrics.baseDown / metrics.baseUp : 0.25,
    colors: renderer.resolveMTextColorContext(),
    columns: data.columns,
  })
  const entity = new AcPdfEntity()
  const fill = AcPdfStyleUtil.fillStyle(renderer.subEntityTraits, renderer.styleContext)
  const stroke = AcPdfStyleUtil.strokeStyle(renderer.subEntityTraits, renderer.styleContext)
  const dv = data.directionVector
  const rotation =
    dv && Math.hypot(dv.x, dv.y) > 1e-9 ? Math.atan2(dv.y, dv.x) : (data.rotation ?? 0)
  const c = Math.cos(rotation),
    s = Math.sin(rotation)
  const ink = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  const columnMinY = new Map<number, number>()
  let currentColumn: number | undefined
  const point = (x: number, y: number) => {
    if (currentColumn !== undefined)
      columnMinY.set(currentColumn, Math.min(columnMinY.get(currentColumn) ?? 0, y))
    ink.minX = Math.min(ink.minX, x)
    ink.minY = Math.min(ink.minY, y)
    ink.maxX = Math.max(ink.maxX, x)
    ink.maxY = Math.max(ink.maxY, y)
    return { x: c * x - s * y, y: s * x + c * y }
  }
  for (const line of layout.lines) {
    currentColumn = line.columnIndex
    for (const run of line.runs) {
      const x = line.dx + run.dx,
        y = line.dy + run.dy
      const rgb = run.rgb ? AcPdfStyleUtil.contrastRgb(run.rgb, renderer.styleContext) : fill.rgb
      const penStyle = { ...stroke, rgb, dashArray: undefined }
      const addStroke = (points: { x: number; y: number }[]) => {
        for (const p of points) entity.box.expandByPoint(p)
        entity.addOp({ kind: 'stroke', points, style: { ...penStyle } })
      }
      const font = fontFor(run.font)
      // STYLE angle is in degrees. TEXT entity obliquing is injected by adapter.
      const oblique = run.obliqueDeg || data.shxObliqueDeg || style.obliqueAngle || 0
      if (!Number.isFinite(oblique) || Math.abs(oblique) >= 85)
        throw new CadError('TEXT_LAYOUT_UNSUPPORTED', 'SHX 倾斜角度超出已验证范围')
      if (font.shx) {
        let pen = 0
        const shear = Math.tan((oblique * Math.PI) / 180)
        for (const char of run.text) {
          const glyph = fonts.glyph(font, char, bigFor(font))
          for (const poly of glyph.shape.polylines)
            if (poly.length >= 2)
              addStroke(
                poly.map((p) =>
                  point(x + pen + (p.x + shear * p.y) * run.size * run.hScale, y + p.y * run.size),
                ),
              )
          pen += (glyph.advance + run.tracking - 1) * run.size * run.hScale
        }
      } else if (run.text) {
        entity.addOp({
          kind: 'text',
          text: run.text,
          hex: '',
          font: font.canonical,
          size: run.size * pdfFonts.scaleFactor(font.canonical),
          ...point(x, y),
          angleDeg: (rotation * 180) / Math.PI,
          hScale: run.hScale,
          tracking: run.tracking,
          obliqueDeg: oblique || undefined,
          style: { ...fill, rgb },
        })
        for (const px of [x, x + run.width])
          for (const py of [y - run.size / 4, y + run.size]) entity.box.expandByPoint(point(px, py))
      }
      const rule = (x0: number, y0: number, x1: number, y1: number) =>
        addStroke([point(x0, y0), point(x1, y1)])
      if (run.bar) rule(x + run.bar.dx0, y + run.bar.dy, x + run.bar.dx1, y + run.bar.dy)
      for (const [on, offset] of [
        [run.underline, -0.05],
        [run.overline, 1.05],
        [run.strike, 0.3],
      ] as const)
        if (on) rule(x, y + offset * run.size, x + run.width, y + offset * run.size)
    }
  }
  if (layout.columnFrames)
    entity.xdtraceColumnFrames = layout.columnFrames.map((frame, i) => ({
      ...frame,
      x: data.position.x + frame.x,
      y: data.position.y,
      height: frame.height || -(columnMinY.get(i) ?? 0),
    }))
  // ActualText is metadata for vector SHX, not a promise of PDF text extraction.
  entity.actualText = layout.lines.map((line) => line.text).join('\n')
  // MTEXT attachment uses the laid-out ink bounds. A nominal SHX descent and
  // final pen advance otherwise shift centered dimension labels by 1/8 height.
  const attachment = data.attachmentPoint ?? 1
  const h = (attachment - 1) % 3,
    v = Math.floor((attachment - 1) / 3)
  if (Number.isFinite(ink.minX)) {
    const dx = data.width > 0 ? 0 : h === 1 ? -(ink.minX + ink.maxX) / 2 : h === 2 ? -ink.maxX : 0
    const dy = v === 1 ? -(ink.minY + ink.maxY) / 2 : v === 2 ? -ink.minY : 0
    entity.applyMatrix(new AcGeMatrix3d().makeTranslation(c * dx - s * dy, s * dx + c * dy, 0))
  }
  entity.applyMatrix(new AcGeMatrix3d().makeTranslation(data.position.x, data.position.y, 0))
  // Pinned pdf-renderer 1.7.4 internal collection hooks; covered by worker tests.
  return renderer.pushEntity(entity)
}

/** Preserve TEXT/ATTRIB oblique information omitted by upstream mtextData. */
export function adaptShxTextRecords(records: any[], fonts: ShxFonts) {
  for (const entity of records) {
    if (!['TEXT', 'ATTRIB', 'ATTDEF', 'MTEXT'].includes(entity.dxfTypeName)) continue
    const style = entity.getTextStyle()
    if (![0, 2, 4, 6].includes(style.textGenerationFlag ?? 0))
      throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '文字样式镜像标志无效', {
        handle: entity.objectId,
      })
    if (style.standardFlag & 4 && !fonts.get(style.font).shx)
      throw new CadError('TEXT_LAYOUT_UNSUPPORTED', 'TrueType 竖排需要明确的竖排字形布局', {
        handle: entity.objectId,
      })
    if (entity.xdtraceMText) continue // Prepared by adaptEmbeddedMText, including masks/columns.
    if (entity.isMTextAttribute)
      throw new CadError('ATTRIBUTE_MTEXT', '多行属性缺少嵌入文字定义', { handle: entity.objectId })
    // A loose ATTDEF displays its tag even when the default value is empty.
    const raw =
      (entity.textString ?? entity.contents ?? '') ||
      (entity.dxfTypeName === 'ATTDEF' ? entity.tag : '')
    if (!raw.trim()) continue
    const handled = fonts.handles({ text: raw }, style)
    if (
      !handled &&
      entity.dxfTypeName !== 'MTEXT' &&
      (entity.generationFlag || style.textGenerationFlag || [3, 5].includes(entity.horizontalMode))
    ) {
      entity.subWorldDraw = (renderer: any) =>
        renderShxSingleLine(renderer, entity, fonts, renderer.textFontManager)
      continue
    }
    if (!handled) continue
    if (entity.dxfTypeName !== 'MTEXT' && fonts.get(style.font).shx) {
      const draw = entity.subWorldDraw.bind(entity)
      entity.subWorldDraw = (renderer: any, delay: any) => {
        const mtext = renderer.mtext
        renderer.mtext = () => renderShxSingleLine(renderer, entity, fonts)
        try {
          return draw(renderer, delay)
        } finally {
          renderer.mtext = mtext
        }
      }
      continue
    }
    if (
      (entity.columnType && !entity.xdtraceColumns) ||
      entity.isBackward ||
      entity.isUpsideDown ||
      (entity.normal &&
        (Math.abs(entity.normal.x) > 1e-9 ||
          Math.abs(entity.normal.y) > 1e-9 ||
          entity.normal.z < 0)) ||
      [3, 5].includes(entity.horizontalMode)
    )
      throw new CadError(
        'TEXT_LAYOUT_UNSUPPORTED',
        'SHX 暂未验证分栏、镜像、非平面及两点对齐文字',
        { handle: entity.objectId },
      )
    const draw = entity.subWorldDraw.bind(entity)
    entity.subWorldDraw = (renderer: any, delay: any) => {
      const mtext = renderer.mtext
      renderer.mtext = function (data: any, textStyle: any, deferred: any) {
        return mtext.call(
          this,
          { ...data, shxObliqueDeg: ((entity.oblique || 0) * 180) / Math.PI },
          textStyle,
          deferred,
        )
      }
      try {
        return draw(renderer, delay)
      } finally {
        renderer.mtext = mtext
      }
    }
  }
}
