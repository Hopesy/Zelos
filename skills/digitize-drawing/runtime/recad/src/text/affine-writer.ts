import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { AcPdfEntity } = require('@mlightcad/pdf-renderer')

/** pdf-renderer 1.7.4 decomposes transformed text into angle/size/width, losing
 * shear and its handedness under nonuniform/mirrored INSERTs. Preserve the full
 * CTM just as PDF does, with the original embedded glyphs and text operators. */
export function installTextAffineWriter() {
  const proto = AcPdfEntity.prototype
  if (proto.xdtraceTextAffine) return
  proto.xdtraceTextAffine = true
  const paint = proto.paint
  proto.paint = function (context: any) {
    const writer = context.writer || context
    if (!writer.xdtraceTextAffine) {
      writer.xdtraceTextAffine = true
      const drawOps = writer.drawOps,
        paintText = writer.paintText
      writer.drawOps = function (ops: any[], map: any, matrix: any) {
        return drawOps.call(
          this,
          ops,
          (op: any) =>
            op.kind === 'text' ? { ...op, xdtraceTextMatrix: matrix } : map ? map(op) : op,
          matrix,
        )
      }
      writer.paintText = function (op: any) {
        this.save()
        try {
          if (op.xdtraceTextMatrix) this.concatMatrix(op.xdtraceTextMatrix)
          return paintText.call(this, op)
        } finally {
          this.restore()
        }
      }
    }
    return paint.call(this, context)
  }
}
