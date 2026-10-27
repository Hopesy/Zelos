import { CadError } from '../contracts.ts'
import type { ShxFonts } from './fonts.ts'

/** Source-CAD plotting only. Decode before filtering, so CAD formatting, stacked
 * fractions and literal percent sequences cannot be mistaken for glyphs. */
export class BestEffortText {
  readonly omissions: any[] = []
  private seen = new Set<string>()
  private current: any

  constructor(
    private db: any,
    private fonts: ShxFonts,
    private pdfFonts: any,
  ) {}

  private record(detail: any, style?: any, data?: any) {
    const entity = this.current
    const position =
      entity?.xdtraceMText?.position || entity?.position || entity?.location || data?.position
    const receipt = {
      ...detail,
      handle: entity?.objectId,
      owner: entity?.ownerId,
      entityType: entity?.dxfTypeName,
      style: style?.name,
      sourceFont: this.db.tables.textStyleTable.getAt(style?.name)?.xdtraceSourceFont || {
        font: style?.font,
        bigFont: style?.bigFont || undefined,
      },
      rawText: entity?.xdtraceMText?.text ?? entity?.textString ?? entity?.contents ?? data?.text,
      position: position && { x: position.x, y: position.y, z: position.z ?? 0 },
      positionSpace: 'entity-local',
      metricsPreserved: false,
    }
    const key = JSON.stringify(receipt)
    if (!this.seen.has(key)) {
      this.seen.add(key)
      this.omissions.push(receipt)
    }
  }

  /** Only known text/font failures may omit text. Geometry/runtime failures propagate. */
  recover(error: unknown, style?: any, data?: any) {
    if (
      !(error instanceof CadError) ||
      ![
        'FONT_MISSING',
        'FONT_GLYPH_MISSING',
        'FONT_GLYPHS_UNSUPPORTED',
        'FONT_INVALID',
        'FONT_PAIR',
        'FONT_ENCODING',
        'FONT_VERTICAL_UNSUPPORTED',
        'FONT_FALLBACK_VERTICAL',
        'FONT_GLYPH_COMPLEXITY',
        'FONT_GLYPH_INVALID',
        'FONT_BIGFONT_EXTENDED',
        'FONT_BIGFONT_OPCODE',
        'FONT_BIGFONT_NESTED',
        'FONT_SHAPE_RECURSION',
        'FONT_SHAPE_MISSING',
        'TEXT_LAYOUT_UNSUPPORTED',
      ].includes(error.code)
    )
      throw error
    this.record({ code: 'TEXT_OMITTED', reason: error.code, message: error.message }, style, data)
  }

  withEntity<T>(entity: any, action: () => T): T {
    const previous = this.current
    this.current = entity
    try {
      return action()
    } finally {
      this.current = previous
    }
  }

  filter(text: string, style: any, inline?: string, data?: any): string {
    const base = this.fonts.get(inline || style.font)
    const big = this.fonts.pair(base, inline ? undefined : style.bigFont)
    const missing: { index: number; codePoint: string }[] = []
    const result = [...text]
      .map((char, index) => {
        let covered: boolean
        if (base.shx) {
          try {
            this.fonts.glyph(base, char, big, !!(style.standardFlag & 4))
            covered = true
          } catch (error) {
            if (!(error instanceof CadError) || error.code !== 'FONT_GLYPH_MISSING') throw error
            covered = false
          }
        } else covered = this.pdfFonts.covers(base.canonical, char)
        if (covered) return char
        missing.push({
          index,
          codePoint: 'U+' + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'),
        })
        // A space prevents labels such as 3%%13210 from turning into the number 310.
        // Original glyph advance is unknown: never claim layout fidelity.
        return ' '
      })
      .join('')
    if (missing.length)
      this.record(
        {
          code: 'TEXT_GLYPHS_OMITTED',
          reason: 'FONT_GLYPH_MISSING',
          font: base.displayName || base.canonical,
          inlineFont: inline,
          decodedText: text,
          renderedText: result,
          replacement: 'space',
          missingCodePoints: [...new Set(missing.map((m) => m.codePoint))],
          missing,
        },
        style,
        data,
      )
    return result
  }
}
