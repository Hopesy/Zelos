import { Point, ShxShapeParser } from '@mlightcad/shx-parser/dist/index.es.js'
import type { ShxShape } from '@mlightcad/shx-parser/dist/shape.js'
import { CadError } from '../contracts.ts'
import { executeShape } from './shape-vm.ts'

// The pinned VM floors the segment count at 10 degrees, flattening shallow
// bulge arcs to a chord. Override this one instance hook for ordinary BigFont.
// Centerline sagitta tolerance is 0.0001 cap units before text transforms.
function bulgeRenderer(cap: number) {
  let points = 0
  return (
    start: Point,
    vector: Point,
    value: number,
    scale: number,
    down: boolean,
    line: Point[],
  ) => {
    const dx = vector.x * scale,
      dy = vector.y * scale
    const end = new Point(start.x + dx, start.y + dy)
    if (!down) return end
    const bulge = Math.max(-127, value) / 127
    if (!bulge || Math.hypot(dx, dy) === 0) {
      line.push(end.clone())
      return end
    }
    const offset = (1 - bulge * bulge) / (4 * bulge)
    const cx = start.x + dx / 2 - dy * offset,
      cy = start.y + dy / 2 + dx * offset
    const radius = Math.hypot(start.x - cx, start.y - cy)
    const sweep = 4 * Math.atan(bulge),
      angle = Math.atan2(start.y - cy, start.x - cx)
    const step = Math.min(Math.PI / 36, 2 * Math.acos(Math.max(-1, 1 - (cap * 0.0001) / radius)))
    const count = Math.max(2, Math.ceil(Math.abs(sweep) / step))
    points += count
    if (!Number.isFinite(points) || points > 100000)
      throw new CadError('FONT_GLYPH_COMPLEXITY', 'BigFont 圆弧细分过多')
    for (let i = 1; i < count; i++) {
      const a = angle + (sweep * i) / count
      line.push(new Point(cx + radius * Math.cos(a), cy + radius * Math.sin(a)))
    }
    line.push(end.clone())
    return end
  }
}

/** Execute ordinary and extended BigFont programs in declared coordinates.
 * See UPSTREAM.md for the format and independent geometry evidence.
 * Subshapes share pen, scale and stack state; they are not independently fitted
 * into their ink bounding boxes. Flattening retains that state in the SHX VM. */
export class BigFont {
  readonly above: number
  readonly below: number
  readonly modes: number
  readonly unitsPerCap: number
  readonly width: number
  readonly extended: boolean
  private programs = new Map<number, Uint8Array>()
  private shapes = new Map<number, ShxShape>()

  constructor(
    private name: string,
    data: Record<number, Uint8Array>,
  ) {
    const definition = data[0]
    const end = definition?.indexOf(0) ?? -1
    if (!definition || end < 0) throw new CadError('FONT_INVALID', 'BigFont 字体定义缺失')
    this.extended = definition.length - end - 1 === 5
    if (![4, 5].includes(definition.length - end - 1))
      throw new CadError('FONT_INVALID', 'BigFont 字体度量长度无效：' + name)
    const metrics = definition.subarray(end + 1)
    this.above = metrics[0]!
    this.below = metrics[1]!
    this.modes = metrics[2]!
    if (metrics[this.extended ? 4 : 3] !== 0 || ![0, 2].includes(this.modes))
      throw new CadError('FONT_VERTICAL_UNSUPPORTED', 'BigFont 模式未验证：' + name)
    // AutoCAD ordinary BigFont with zero ascender uses the default 8-unit cap.
    // Native reference fixtures cover this independently of gbcbig's filename.
    this.unitsPerCap = this.above || 8
    this.width = this.extended ? metrics[3]! : this.unitsPerCap
    if (!this.width || (this.extended && this.below !== 0))
      throw new CadError('FONT_INVALID', '扩展 BigFont 字体度量无效：' + name)
    for (const [key, bytes] of Object.entries(data)) {
      if (+key === 0) continue
      const zero = bytes.indexOf(0)
      if (zero < 0 || zero === bytes.length - 1)
        throw new CadError('FONT_INVALID', 'BigFont 字形缺少名称分隔或指令：' + name)
      this.programs.set(+key, bytes.subarray(zero + 1))
    }
  }

  private commandEnd(bytes: Uint8Array, at: number): number {
    // Skip nested direction prefixes without recursion on untrusted font data.
    while (bytes[at] === 14) at++
    const code = bytes[at]
    if (code === undefined) throw new CadError('FONT_INVALID', 'BigFont 指令截断：' + this.name)
    let end = at + 1
    if ([3, 4, 7].includes(code)) end++
    if ([8, 10].includes(code)) end += 2
    if (code === 11) end += 5
    if (code === 12) end += 3
    if (code === 7 && bytes[at + 1] === 0)
      throw new CadError('FONT_BIGFONT_EXTENDED', '扩展 BigFont 子形状尚未验证：' + this.name)
    if ([9, 13].includes(code)) {
      while (true) {
        if (end + 1 >= bytes.length) throw new CadError('FONT_INVALID', 'BigFont 位移序列截断')
        const done = bytes[end] === 0 && bytes[end + 1] === 0
        end += 2
        if (done) break
        if (code === 13) end++
      }
    }
    if (end > bytes.length) throw new CadError('FONT_INVALID', 'BigFont 指令参数截断')
    if (code === 15) throw new CadError('FONT_BIGFONT_OPCODE', 'BigFont 未支持的指令 15')
    return end
  }

  glyph(code: number, vertical = false): ShxShape {
    if (this.extended || vertical || [...this.programs.values()].some((p) => p.includes(11))) {
      const key = code + (vertical ? 65536 : 0)
      let shape = this.shapes.get(key)
      if (!shape) {
        shape = executeShape(this.programs, code, {
          cap: this.unitsPerCap,
          width: this.width,
          vertical,
          extended: this.extended,
        })
        this.shapes.set(key, shape)
      }
      return shape
    }
    const cached = this.shapes.get(code)
    if (cached) return cached
    const output: number[] = []
    let stack = 0
    let commands = 0
    const expand = (id: number, chain: number[]) => {
      if (chain.includes(id) || chain.length >= 64)
        throw new CadError('FONT_SHAPE_RECURSION', 'BigFont 子形状循环或过深：' + this.name)
      const bytes = this.programs.get(id)
      if (!bytes) throw new CadError('FONT_SHAPE_MISSING', 'BigFont 子形状缺失：' + id)
      for (let at = 0; at < bytes.length;) {
        if (++commands > 100000)
          throw new CadError('FONT_GLYPH_COMPLEXITY', 'BigFont 单个字形指令过多')
        const op = bytes[at]!
        const end = this.commandEnd(bytes, at)
        if (op === 0) {
          if (bytes.subarray(end).some((value) => value !== 0))
            throw new CadError('FONT_INVALID', 'BigFont 结束指令后存在额外数据')
          return
        }
        // These programs are executed horizontally. Skip the entire next
        // instruction (including variable-length displacements or subshape call).
        if (op === 14) {
          if (this.modes !== 2)
            throw new CadError('FONT_BIGFONT_OPCODE', 'BigFont 方向指令需要双向模式')
          at = end
          continue
        }
        if (op === 7) expand(bytes[at + 1]!, [...chain, id])
        else {
          if ([3, 4].includes(op) && bytes[at + 1] === 0)
            throw new CadError('FONT_INVALID', 'BigFont 缩放因子不能为零')
          if ((op === 5 && ++stack > 4) || (op === 6 && --stack < 0))
            throw new CadError('FONT_INVALID', 'BigFont 位置栈溢出或下溢')
          // Upstream fractional arcs multiply the high radius byte by 255;
          // reject this unverified opcode instead of quietly changing the arc.
          if (op === 11) throw new CadError('FONT_BIGFONT_OPCODE', 'BigFont 分数圆弧尚未验证')
          for (let i = at; i < end; i++) output.push(bytes[i]!)
          if (output.length > 100000)
            throw new CadError('FONT_GLYPH_COMPLEXITY', 'BigFont 单个字形指令过多')
        }
        at = end
      }
      throw new CadError('FONT_INVALID', 'BigFont 字形缺少结束指令')
    }
    expand(code, [])
    if (stack !== 0) throw new CadError('FONT_INVALID', 'BigFont 位置栈未平衡')
    output.push(0)
    // Use the existing SHX geometry VM after correctly decoding BigFont records
    // and calls. Raw shapes avoid heuristic ink-box/baseline normalization.
    const parser = new ShxShapeParser({
      header: { fileHeader: 'AutoCAD-86', fontType: 'shapes', fileVersion: '1.0' },
      content: {
        data: { 0: new Uint8Array([0]), [code]: Uint8Array.from(output) },
        info: this.name,
        baseUp: this.unitsPerCap,
        baseDown: 0,
        height: this.unitsPerCap,
        width: this.unitsPerCap,
        orientation: 'horizontal',
        isExtended: false,
      },
    })
    const hooks = parser as unknown as { handleArcSegment: ReturnType<typeof bulgeRenderer> }
    if (typeof hooks.handleArcSegment !== 'function')
      throw new CadError('FONT_ENGINE_VERSION', 'SHX 圆弧适配接口发生变化')
    hooks.handleArcSegment = bulgeRenderer(this.unitsPerCap)
    const shape = parser.getCharShape(code, 1)
    if (!shape) throw new CadError('FONT_GLYPH_INVALID', 'BigFont 字形无法执行')
    this.shapes.set(code, shape)
    return shape
  }
}
