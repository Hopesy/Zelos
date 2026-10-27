import { CadError } from '../contracts.ts'
import { baseFontManifest } from '../base-fonts.ts'
import { prepareFont, type FontResource } from './fonts.ts'
import { parseMText, type AcPdfMTextSegment } from './AcPdfMTextParser.ts'
import { singleLineCodes } from './single-line-codes.ts'

/** Explicit source-CAD plotting policy. Never substitutes SHAPE/linetype shape
 * libraries, available-but-broken fonts, or readback resources. The original
 * style snapshot stays in the report; only this worker's layout table changes. */
export async function substituteMissingText(
  db: any,
  records: any[],
  lineTypes: Set<string>,
  fonts: Map<string, FontResource>,
  load: (catalog: string, names: Set<string>) => Promise<Map<string, FontResource>>,
  bestEffort = false,
) {
  const activeStyles = new Set<string>(),
    inline = new Set<string>(),
    shapeStyles = new Set<string>()
  for (const entity of records) {
    if (entity.dxfTypeName === 'SHAPE') {
      const style = entity.getTextStyle?.()
      if (style?.name) shapeStyles.add(style.name)
      continue
    }
    if (entity.getTextStyle) activeStyles.add(entity.getTextStyle().name)
    if (entity.xdtraceMText) activeStyles.add(entity.xdtraceMText.styleName)
    for (const match of String(entity.xdtraceMText?.text || entity.contents || '').matchAll(
      /\\[fF]([^;|]+)[^;]*;/g,
    ))
      inline.add(match[1]!.toLowerCase())
  }
  for (const lt of db.tables.linetypeTable.newIterator()) {
    if (!lineTypes.has(lt.name.toLowerCase())) continue
    for (const part of lt.getAttrWithoutException('pattern') || []) {
      const style = part.styleObjectId
        ? db.getObjectById(part.styleObjectId)
        : db.tables.textStyleTable.getAt(part.style)
      if (!style || !(part.elementTypeFlag & 6)) continue
      if (part.elementTypeFlag & 4) shapeStyles.add(style.name)
      else activeStyles.add(style.name)
    }
  }
  const candidates = [...db.tables.textStyleTable.newIterator()].filter((record: any) => {
    const s = record.textStyle
    return (
      activeStyles.has(record.name) &&
      !shapeStyles.has(record.name) &&
      !record.isShapeFile &&
      (!fonts.has(String(s.font).toLowerCase()) ||
        (s.bigFont && !fonts.has(String(s.bigFont).toLowerCase())))
    )
  })
  const missingInline = [...inline].filter((name) => !fonts.has(name))
  const fallback = (await load(baseFontManifest, new Set(['noto sans sc']))).get('noto sans sc')
  if (!fallback) throw new CadError('FONT_PACK_INTEGRITY', '内置替代字体不存在')
  // Use a private canonical name so supplied aliases cannot shadow this face.
  const entry = {
    ...fallback,
    canonical: '__xdtrace_missing_text_' + fallback.sha256,
    displayName: fallback.canonical,
  }
  fonts.set(entry.canonical.toLowerCase(), entry)
  const receipts: any[] = []
  for (const record of candidates) {
    const s = record.textStyle
    for (const name of [s.font, s.bigFont]) {
      const supplied = name && fonts.get(String(name).toLowerCase())
      if (!supplied) continue
      prepareFont(supplied)
      if (supplied.kind === 'shape')
        throw new CadError('FONT_PAIR', '形状库不能作为文字替代的来源：' + name)
    }
    if (!bestEffort && s.standardFlag & 4)
      throw new CadError(
        'FONT_FALLBACK_VERTICAL',
        '缺失的竖排字体不能用横排字体替代：' + record.name,
      )
    receipts.push({
      style: record.name,
      requested: s.font,
      bigFont: s.bigFont || undefined,
      actual: fallback.canonical,
      source: 'missing-cad-text-substitution',
      sha256: entry.sha256,
      substituted: true,
      metricsPreserved: false,
    })
    record.xdtraceSourceFont = { font: s.font, bigFont: s.bigFont || undefined }
    record.fileName = entry.canonical
    record.bigFontFileName = ''
    record.setAttr('extendedFont', undefined)
  }
  for (const name of missingInline) {
    if (!bestEffort && name.startsWith('@'))
      throw new CadError('FONT_FALLBACK_VERTICAL', '竖排内嵌字体不能用横排字体替代：' + name)
    fonts.set(name, entry)
    receipts.push({
      requested: name,
      actual: fallback.canonical,
      source: 'missing-cad-text-substitution',
      sha256: entry.sha256,
      substituted: true,
      metricsPreserved: false,
    })
  }
  return receipts
}

/** A valid Latin TTF may lack Chinese/symbol glyphs. With the same explicit
 * substitution policy, replace affected text styles/inline faces and verify
 * the replacement covers each decoded run before any layout is collected. */
export function substituteUncoveredText(
  db: any,
  records: any[],
  fonts: Map<string, FontResource>,
  pdfFonts: any,
  bestEffort = false,
) {
  const fallback = [...fonts.values()].find((f) =>
    f.canonical.startsWith('__xdtrace_missing_text_'),
  )!
  const receipts: any[] = [],
    changedStyles = new Set<string>(),
    changedInline = new Set<string>()
  let currentEntity: any
  const inspect = (style: any, text: string, inline?: string) => {
    if (!text.trim()) return
    const font = fonts.get(String(inline || style.font).toLowerCase())
    if (!font || font.shx || /\.shx$/i.test(font.file) || pdfFonts.covers(font.canonical, text))
      return
    if (!bestEffort && !pdfFonts.covers(fallback.canonical, text))
      throw new CadError('FONT_GLYPH_MISSING', '内置替代字体仍缺字', {
        handle: currentEntity?.objectId,
        style: style.name,
        sourceFont: db.tables.textStyleTable.getAt(style.name)?.xdtraceSourceFont || {
          font: style.font,
        },
        font: font.canonical,
        rawText:
          currentEntity?.xdtraceMText?.text || currentEntity?.textString || currentEntity?.contents,
        text,
        missingCodePoints: [
          ...new Set([...text].filter((c) => !pdfFonts.covers(fallback.canonical, c))),
        ].map((c) => 'U+' + c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')),
      })
    if (!bestEffort && (style.standardFlag & 4 || inline?.startsWith('@')))
      throw new CadError('FONT_FALLBACK_VERTICAL', '缺字的竖排文字不能用横排字体替代')
    const target = inline ? undefined : db.tables.textStyleTable.getAt(style.name)
    if (!inline && (!target || target.isShapeFile)) return
    const changed = inline ? changedInline : changedStyles,
      key = inline?.toLowerCase() || style.name
    if (changed.has(key)) return
    changed.add(key)
    receipts.push({
      style: inline ? undefined : style.name,
      requested: inline || style.font,
      actual: fallback.displayName,
      source: 'missing-cad-glyph-substitution',
      sha256: fallback.sha256,
      substituted: true,
      metricsPreserved: false,
    })
    if (inline) fonts.set(key, fallback)
    else {
      target.xdtraceSourceFont ||= { font: style.font, bigFont: style.bigFont || undefined }
      target.fileName = fallback.canonical
      target.bigFontFileName = ''
      target.setAttr('extendedFont', undefined)
    }
  }
  for (const entity of records) {
    if (!['TEXT', 'ATTRIB', 'ATTDEF', 'MTEXT'].includes(entity.dxfTypeName)) continue
    currentEntity = entity
    const style = entity.xdtraceMText
      ? db.tables.textStyleTable.getAt(entity.xdtraceMText.styleName)?.textStyle
      : entity.getTextStyle()
    if (!style) continue
    const raw = entity.xdtraceMText?.text || entity.textString || entity.contents || ''
    if (entity.dxfTypeName === 'MTEXT' || entity.xdtraceMText) {
      const visit = (segments: AcPdfMTextSegment[]) => {
        for (const segment of segments) {
          if (segment.text) inspect(style, segment.text, segment.style.fontName)
          if (segment.stack) {
            visit(segment.stack.num)
            visit(segment.stack.den)
          }
        }
      }
      for (const paragraph of parseMText(raw, { size: 1, hScale: 1 })) visit(paragraph.segments)
    } else
      inspect(
        style,
        singleLineCodes(raw)
          .map((token) => ('text' in token ? token.text : ''))
          .join(''),
      )
  }
  return receipts
}
