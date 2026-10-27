import { createRequire } from 'node:module'
import type { RenderOptions } from './contracts.ts'
const { AcPdfEntity } = createRequire(import.meta.url)('@mlightcad/pdf-renderer')

/** pdf-renderer 1.7.4 hardcodes round caps/joins in its two stroke writers.
 * The worker has one explicit uniform plot policy; translate only those exact
 * graphics-state operators, never text/geometry or arbitrary stream bytes. */
export function installLineEndPolicy(plan: RenderOptions) {
  const cap = { butt: 0, round: 1, square: 2 }[plan.lineCap]
  const join = { miter: 0, round: 1, bevel: 2 }[plan.lineJoin]
  const paint = AcPdfEntity.prototype.paint
  AcPdfEntity.prototype.paint = function (context: any) {
    const writer = context.writer || context
    if (!writer.xdtraceLineEnds) {
      writer.xdtraceLineEnds = true
      const push = writer.push
      writer.push = function (chunk: string) {
        return push.call(this, chunk.replaceAll(' w 1 J 1 j\n', ` w ${cap} J ${join} j\n`))
      }
    }
    return paint.call(this, context)
  }
}
