import path from 'node:path'
import iconv from 'iconv-lite'
import {
  ShxFont,
  ShxAdvanceWidthStrategy,
  InkWidthAdvanceStrategy,
} from '@mlightcad/shx-parser/dist/index.es.js'
import type { ShxShape } from '@mlightcad/shx-parser/dist/shape.js'
import { CadError } from '../contracts.ts'
import { BigFont } from './bigfont.ts'
import { executeShape } from './shape-vm.ts'

export interface FontResource {
  canonical: string
  displayName?: string
  file: string
  bytes: Buffer
  sha256: string
  encoding?: 'gbk' | 'big5' | 'shift_jis' | 'cp949'
  shx?: ShxFont
  bigFont?: BigFont
  kind?: 'font' | 'shape'
  faceIndex?: number
  derivedSha256?: string
}

// Matches Recad mtext-renderer 0.13.3 ShxPenAdvanceStrategy (MIT).
class PenAdvance extends ShxAdvanceWidthStrategy {
  resolve(shape: ShxShape, cell: number) {
    const x = shape.lastPoint?.x ?? 0
    if (shape.hasExplicitAdvance) return x
    if (!shape.polylines.some((p) => p.length >= 2)) return x > 1e-6 ? x : cell
    return x > 1e-6 && x >= shape.bbox.maxX - 1e-6
      ? x
      : InkWidthAdvanceStrategy.computeAdvance(shape, cell)
  }
  markAlignedAdvanceExplicit() {
    return true
  }
}
const advance = new PenAdvance()

// Upstream parsers warn and continue after truncated font records. In an isolated
// worker these synchronous operations must instead fail the complete conversion.
function strictParse<T>(name: string, fn: () => T): T {
  const warn = console.warn
  const warnings: string[] = []
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(' '))
  }
  try {
    const value = fn()
    if (warnings.length) throw new Error(warnings.join('; '))
    return value
  } catch (error) {
    throw new CadError('FONT_INVALID', '字体解析失败：' + name, String(error))
  } finally {
    console.warn = warn
  }
}

export function prepareFont(font: FontResource) {
  const ext = path.extname(font.file).toLowerCase()
  if (ext === '.shx') {
    if (
      !/^AutoCAD-86 (shapes|unifont|bigfont) 1\.[01]\r\n\x1a/.test(
        font.bytes.subarray(0, 40).toString('latin1'),
      )
    )
      throw new CadError('FONT_INVALID', 'SHX 文件头无效：' + font.canonical)
    font.shx = strictParse(font.canonical, () => new ShxFont(Uint8Array.from(font.bytes).buffer))
    const { header, content } = font.shx.fontData
    if (font.kind === 'shape') {
      if (header.fontType !== 'shapes' || font.encoding)
        throw new CadError('SHAPE_LIBRARY', '形状库必须是 shapes SHX，不能配置文字编码')
      return
    }
    if (header.fontType === 'bigfont') {
      if (!font.encoding)
        throw new CadError('FONT_ENCODING', 'BigFont 必须显式指定 encoding：' + font.canonical)
      font.bigFont = new BigFont(font.canonical, content.data)
      return
    }
    if (
      (header.fontType !== 'unifont' && !content.data[0]) ||
      !Number.isFinite(content.height) ||
      content.height <= 0 ||
      !Number.isFinite(content.baseUp) ||
      content.baseUp <= 0
    )
      throw new CadError(
        'FONT_INVALID',
        'SHX 缺少有效字体度量（不能将 SHAPE 库当作字体）：' + font.canonical,
      )
    if (font.encoding)
      throw new CadError('FONT_ENCODING', 'encoding 仅用于 BigFont：' + font.canonical)
  } else {
    if (
      !['.ttf', '.otf'].includes(ext) &&
      !(ext === '.ttc' && font.faceIndex !== undefined && font.derivedSha256)
    )
      throw new CadError('FONT_FORMAT', '仅支持独立 TTF/OTF 和 SHX 字体')
    if (font.encoding) throw new CadError('FONT_ENCODING', 'encoding 仅用于 BigFont')
  }
}

export class ShxFonts {
  private prepared = new Set<FontResource>()
  private cache = new Map<FontResource, Map<number, ShxShape>>()
  private coverage = new Map<FontResource, Map<string, number>>()
  constructor(
    private fonts: Map<string, FontResource>,
    private used: (font: FontResource) => void,
  ) {}

  get(name: string): FontResource {
    const font = this.fonts.get(String(name).toLowerCase())
    if (!font) throw new CadError('FONT_MISSING', '字体资源未配置：' + name)
    if (!this.prepared.has(font)) {
      prepareFont(font)
      this.prepared.add(font)
    }
    return font
  }
  handles(data: any, style: any) {
    return Boolean(
      this.get(style.font).shx ||
      style.bigFont ||
      [...String(data.text).matchAll(/\\[fF]([^;|]+)[^;]*;/g)].some((m) => this.get(m[1]!).shx),
    )
  }
  pair(base: FontResource, bigName?: string): FontResource | undefined {
    if (base.kind === 'shape') throw new CadError('FONT_PAIR', '形状库不能用于文字排版')
    if (base.shx?.fontData.header.fontType === 'bigfont')
      throw new CadError('FONT_PAIR', 'BigFont 必须作为文字样式的辅助字体')
    if (!bigName) return undefined
    const big = this.get(bigName)
    if (!base.shx || big.shx?.fontData.header.fontType !== 'bigfont')
      throw new CadError('FONT_PAIR', 'BigFont 需要 SHX 主字体和有效的 BigFont 配对')
    return big
  }
  glyph(base: FontResource, char: string, big?: FontResource, vertical = false) {
    // NBSP is a spacing instruction; use the declared space glyph metrics.
    const ch = char === '\u00a0' ? ' ' : char
    let font = base,
      code = ch.codePointAt(0)!
    if (!font.shx?.hasChar(code) && big) {
      const encoded = iconv.encode(ch, big.encoding!)
      if (encoded.length === 2 && iconv.decode(encoded, big.encoding!) === ch) {
        font = big
        code = encoded.readUInt16BE()
      }
    }
    if (!font.shx?.hasChar(code))
      throw new CadError('FONT_GLYPH_MISSING', '字体缺字：' + char, {
        unicode: 'U+' + char.codePointAt(0)!.toString(16).toUpperCase(),
        font: base.canonical,
        bigFont: big?.canonical,
        encoding: big?.encoding,
      })
    let cache = this.cache.get(font)
    if (!cache) this.cache.set(font, (cache = new Map()))
    const cacheKey = code + (vertical ? 65536 : 0)
    let shape = cache.get(cacheKey)
    if (!shape) {
      if (font.bigFont) {
        if (vertical && font.bigFont.modes !== 2)
          throw new CadError('FONT_VERTICAL_UNSUPPORTED', '竖排需要双向 BigFont')
        shape = font.bigFont.glyph(code, vertical)
      } else {
        const metrics = font.shx!.fontData.content
        if (vertical) {
          if (!(metrics as any).dualOrientation && metrics.orientation !== 'vertical')
            throw new CadError(
              'FONT_VERTICAL_UNSUPPORTED',
              '竖排需要双向或竖排字体：' + font.canonical,
            )
          shape = executeShape(
            new Map(Object.entries(metrics.data).map(([id, bytes]) => [+id, bytes as Uint8Array])),
            code,
            {
              cap: metrics.baseUp,
              width: metrics.width,
              vertical: true,
              unicode: font.shx!.fontData.header.fontType === 'unifont',
            },
          )
        } else {
          // CAD height denotes the cap height; upstream size denotes the full cell.
          shape = strictParse(font.canonical, () =>
            font.shx!.getLayoutCharShape(code, metrics.height / metrics.baseUp, advance),
          )
        }
      }
      if (
        !shape ||
        !Number.isFinite(shape.lastPoint?.x) ||
        shape.polylines.some((p) =>
          p.some((v) => !Number.isFinite(v.x) || !Number.isFinite(v.y)),
        ) ||
        (ch !== ' ' && !shape.polylines.some((p) => p.length >= 2))
      )
        throw new CadError('FONT_GLYPH_INVALID', '字形为空或无效：' + char)
      cache.set(cacheKey, shape)
    }
    this.used(font)
    let coverage = this.coverage.get(font)
    if (!coverage) this.coverage.set(font, (coverage = new Map()))
    coverage.set(char, code)
    return { shape, advance: shape.lastPoint!.x }
  }
  shape(name: string | undefined, code: number | undefined, fontName?: string) {
    const candidates = fontName
      ? [this.get(fontName)]
      : [...new Set(this.fonts.values())]
          .filter((f) => f.kind === 'shape')
          .map((f) => this.get(f.canonical))
    const matched = candidates.filter((f) =>
      name ? f.shx?.hasShape(name) : code != null && f.shx?.hasChar(code),
    )
    if (matched.length !== 1)
      throw new CadError('SHAPE_DEFINITION', '形状定义缺失或存在同名冲突', {
        name,
        code,
        font: fontName,
      })
    const font = matched[0]!,
      id = name ? font.shx!.getShapeCode(name)! : code!
    // SHAPE scales native coordinates, independent of font cap/cell metrics.
    const size = font.shx!.fontData.content.data[0] ? font.shx!.fontData.content.height : 1
    const shape: ShxShape | undefined = strictParse(font.canonical, () =>
      font.shx!.getCharShape(id, size),
    )
    if (
      !shape ||
      !shape.polylines.some((p) => p.length >= 2) ||
      shape.polylines.some((p) => p.some((v) => !Number.isFinite(v.x) || !Number.isFinite(v.y)))
    )
      throw new CadError('SHAPE_INVALID', '形状为空或坐标无效', { name, code })
    this.used(font)
    let coverage = this.coverage.get(font)
    if (!coverage) this.coverage.set(font, (coverage = new Map()))
    coverage.set(name || '#' + id, id)
    return shape
  }
  audit() {
    return [...this.coverage].map(([font, glyphs]) => ({
      name: font.canonical,
      sha256: font.sha256,
      type: font.shx!.fontData.header.fontType,
      encoding: font.encoding,
      bigFontMetrics: font.bigFont
        ? {
            above: font.bigFont.above,
            below: font.bigFont.below,
            modes: font.bigFont.modes,
            unitsPerCap: font.bigFont.unitsPerCap,
          }
        : undefined,
      glyphs: [...glyphs].map(([char, code]) => ({ char, code })),
    }))
  }
}
