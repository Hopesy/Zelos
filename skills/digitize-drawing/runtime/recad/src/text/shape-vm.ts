import { Point, ShxShape } from '@mlightcad/shx-parser/dist/index.es.js'
import { CadError } from '../contracts.ts'

/** Strict SHX bytecode execution in declared font coordinates. Used for
 * extended BigFont and vertical programs; no ink-box fitting or glyph fallback. */
export function executeShape(
  programs: Map<number, Uint8Array>,
  code: number,
  options: { cap: number; width: number; vertical: boolean; unicode?: boolean; extended?: boolean },
) {
  let x = 0,
    y = 0,
    sx = 1,
    sy = 1,
    down = true,
    operations = 0,
    points = 0,
    extendedDepth = 0
  const lines: Point[][] = [],
    stack: [number, number][] = []
  let line: Point[] | undefined
  const signed = (n: number) => (n > 127 ? n - 256 : n)
  const fail = (message: string): never => {
    throw new CadError('FONT_INVALID', message)
  }
  function move(nx: number, ny: number) {
    if (![nx, ny].every(Number.isFinite) || ++points > 100000) fail('SHX 坐标或复杂度无效')
    if (down) {
      if (!line) {
        line = [new Point(x / options.cap, y / options.cap)]
        lines.push(line)
      }
      line.push(new Point(nx / options.cap, ny / options.cap))
    } else line = undefined
    x = nx
    y = ny
  }
  function arc(radius: number, start: number, sweep: number) {
    if (!(radius > 0) || !Number.isFinite(sweep)) fail('SHX 圆弧参数无效')
    const cx = x - radius * Math.cos(start) * sx,
      cy = y - radius * Math.sin(start) * sy
    const r = radius * Math.max(Math.abs(sx), Math.abs(sy))
    const step = Math.min(Math.PI / 36, 2 * Math.acos(Math.max(-1, 1 - (options.cap * 0.0001) / r)))
    const count = Math.max(2, Math.ceil(Math.abs(sweep) / step))
    if (!Number.isFinite(count) || count > 100000) fail('SHX 圆弧细分过多')
    for (let i = 1; i <= count; i++) {
      const a = start + (sweep * i) / count
      move(cx + radius * Math.cos(a) * sx, cy + radius * Math.sin(a) * sy)
    }
  }
  function bulge(dx: number, dy: number, value: number) {
    if (value === -128) fail('SHX bulge 不能为 -128')
    const nx = x + dx * sx,
      ny = y + dy * sy,
      b = value / 127
    if (!b || (!dx && !dy)) {
      move(nx, ny)
      return
    }
    const offset = (1 - b * b) / (4 * b)
    const cx = dx / 2 - dy * offset,
      cy = dy / 2 + dx * offset
    arc(Math.hypot(cx, cy), Math.atan2(-cy, -cx), 4 * Math.atan(b))
    // Prevent accumulation of round-off after repeated arc instructions.
    x = nx
    y = ny
  }
  function run(id: number, chain: number[]) {
    if (chain.includes(id) || chain.length >= 64) fail('SHX 子形状递归或深度超限')
    const bytes = programs.get(id)
    if (!bytes) fail('SHX 子形状缺失：' + id)
    let at = 0
    const next = () => {
      if (at >= bytes!.length) fail('SHX 指令截断')
      return bytes![at++]!
    }
    function command(execute: boolean): boolean {
      if (++operations > 100000) fail('SHX 字形指令过多')
      const op = next()
      if (!op) return false
      if (op >= 16) {
        const dirs = [
          [1, 0],
          [1, 0.5],
          [1, 1],
          [0.5, 1],
          [0, 1],
          [-0.5, 1],
          [-1, 1],
          [-1, 0.5],
          [-1, 0],
          [-1, -0.5],
          [-1, -1],
          [-0.5, -1],
          [0, -1],
          [0.5, -1],
          [1, -1],
          [1, -0.5],
        ]
        const d = dirs[op & 15]!,
          length = op >> 4
        if (execute) move(x + d[0]! * length * sx, y + d[1]! * length * sy)
      } else if (op === 14) {
        if (!command(execute && options.vertical)) fail('SHX 方向指令后缺少有效命令')
      } else if (op === 1 || op === 2) {
        if (execute) {
          down = op === 1
          if (!down) line = undefined
        }
      } else if (op === 3 || op === 4) {
        const value = next()
        if (!value) fail('SHX 缩放为零')
        if (execute) {
          const scale = op === 3 ? 1 / value : value
          sx *= scale
          sy *= scale
        }
      } else if (op === 5) {
        if (execute) {
          if (stack.length >= 4) fail('SHX 位置栈溢出')
          stack.push([x, y])
        }
      } else if (op === 6) {
        if (execute) {
          const p = stack.pop()
          if (!p) fail('SHX 位置栈下溢')
          x = p![0]
          y = p![1]
          line = undefined
        }
      } else if (op === 7) {
        const first = next()
        if (!first && options.extended) {
          const child = next() * 256 + next(),
            baseX = next(),
            baseY = next(),
            bx = signed(baseX),
            by = signed(baseY),
            width = next(),
            height = next()
          if (!width || !height || !options.width) fail('SHX 扩展子形状尺寸无效')
          if (execute) {
            if (extendedDepth)
              throw new CadError(
                'FONT_BIGFONT_NESTED',
                '嵌套扩展 BigFont 子形状的坐标恢复尚未完成独立核验',
              )
            const saved = { x, y, sx, sy, down }
            x += bx * sx
            y += by * sy
            // Compiled BigFont primitives use the inclusive horizontal cell
            // and compensate the nominal (cap + 3) character advance. Native
            // fixtures vary cap, cell width, primitive size and terminal pen.
            sx *= (width * (options.width + 1)) / (options.cap * options.width)
            sy *= height / options.cap
            line = undefined
            extendedDepth++
            try {
              run(child, [...chain, id])
            } finally {
              extendedDepth--
            }
            // Compiled BigFont places with signed origins but restores the
            // cursor with the original byte values (including their high bit).
            const nextX = x - baseX * saved.sx - (options.cap + 3) * sx
            const nextY = y - baseY * saved.sy
            ;({ sx, sy, down } = saved)
            x = nextX
            y = nextY
            line = undefined
          }
        } else {
          const child = options.unicode ? first * 256 + next() : first
          if (execute) run(child, [...chain, id])
        }
      } else if (op === 8 || op === 9 || op === 12 || op === 13) {
        do {
          const dx = signed(next()),
            dy = signed(next())
          if ((op === 9 || op === 13) && !dx && !dy) break
          const b = op >= 12 ? signed(next()) : 0
          if (execute) bulge(dx, dy, b)
          if (op === 8 || op === 12) break
        } while (true)
      } else if (op === 10 || op === 11) {
        const startOffset = op === 11 ? next() : 0,
          endOffset = op === 11 ? next() : 0
        const high = op === 11 ? next() : 0,
          radius = high * 256 + next(),
          flags = signed(next())
        const packed = flags & 127,
          direction = flags < 0 ? -1 : 1
        const span = packed & 7 || 8
        let start = (((packed >> 4) + (direction * startOffset) / 256) * Math.PI) / 4
        let sweep =
          (direction * (span - (endOffset ? 1 : 0) + (endOffset - startOffset) / 256) * Math.PI) / 4
        if (op === 11) {
          // CAD's compiled-font engine rounds fractional endpoints to whole
          // degrees. Independent offset/high-radius fixtures guard this rule.
          const round = (degrees: number) =>
            (Math.sign(degrees) * Math.round(Math.abs(degrees)) * Math.PI) / 180
          const end = round(
            ((packed >> 4) + direction * (span - (endOffset ? 1 : 0))) * 45 +
              (direction * endOffset * 45) / 256,
          )
          start = round((packed >> 4) * 45 + (direction * startOffset * 45) / 256)
          sweep = end - start
        }
        if (execute) arc(radius, start, sweep)
      } else fail('SHX 未知指令：' + op)
      return true
    }
    while (command(true)) {
      /* bounded bytecode */
    }
    if (bytes!.subarray(at).some((b) => b !== 0)) fail('SHX 结束指令后存在数据')
  }
  run(code, [])
  if (stack.length) fail('SHX 位置栈未平衡')
  return new ShxShape(new Point(x / options.cap, y / options.cap), lines, true)
}
