import { clippedVectorBounds } from './clip-bounds.ts'
import type { TextInkBounds } from './text/ink-bounds.ts'

/** Repeated AABB transforms inflate cached INSERT bounds, especially when WCS
 * attributes are moved into and back out of an INSERT. Measure collected vector
 * operations through the same composed CTM used by PDF paint instead.
 *
 * Loaded text uses actual glyph ink through the same composed CTM. Image/other
 * specialized operations retain the conservative resource-aware box. Never drop an
 * unmeasured operation to make bounds smaller.
 * Stroke widths are physical plot units; these are geometry/centerline bounds. */
export function collectedBounds(root: any, textInk?: TextInkBounds) {
  const bounds = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } }
  const hasClip = (node: any): boolean =>
    !!node.clipBox ||
    !!node.userData?.xdtraceBlockClip ||
    Array.from({ length: node.childCount }, (_, i) => node.childAt(i)).some(hasClip)
  if (hasClip(root)) return clippedVectorBounds(root, textInk)
  let complete = true
  root.forEachWorldOp((op: any, matrix: any) => {
    const add = (p: { x: number; y: number }) => {
      const m = matrix?.elements
      const x = m ? m[0] * p.x + m[4] * p.y + m[12] : p.x
      const y = m ? m[1] * p.x + m[5] * p.y + m[13] : p.y
      bounds.min.x = Math.min(bounds.min.x, x)
      bounds.min.y = Math.min(bounds.min.y, y)
      bounds.max.x = Math.max(bounds.max.x, x)
      bounds.max.y = Math.max(bounds.max.y, y)
    }
    if (op.kind === 'stroke') for (const p of op.points) add(p)
    else if (op.kind === 'fill' || op.kind === 'gradient')
      for (const loop of op.loops) for (const p of loop) add(p)
    else if (op.kind === 'text' && textInk) {
      // Keep a 1/1000-em guard for PDF number quantization and edge rasterization.
      // An exact outline corner used as a clipping boundary can trim antialiased
      // ink. Apply it before the instance CTM, never union a stale INSERT AABB.
      const guard = Math.abs(op.size) * 0.001
      for (const loop of textInk(op))
        for (const p of loop) {
          add({ x: p.x - guard, y: p.y - guard })
          add({ x: p.x + guard, y: p.y - guard })
          add({ x: p.x - guard, y: p.y + guard })
          add({ x: p.x + guard, y: p.y + guard })
        }
    } else if (op.kind === 'circle') {
      // POINT and dotted linetypes use circle ops. Their existence must not
      // pull stale INSERT cache boxes (including remote block origins) in.
      const m = matrix?.elements
      const cx = m ? m[0] * op.x + m[4] * op.y + m[12] : op.x
      const cy = m ? m[1] * op.x + m[5] * op.y + m[13] : op.y
      const rx = Math.abs(op.r) * (m ? Math.hypot(m[0], m[4]) : 1)
      const ry = Math.abs(op.r) * (m ? Math.hypot(m[1], m[5]) : 1)
      bounds.min.x = Math.min(bounds.min.x, cx - rx)
      bounds.min.y = Math.min(bounds.min.y, cy - ry)
      bounds.max.x = Math.max(bounds.max.x, cx + rx)
      bounds.max.y = Math.max(bounds.max.y, cy + ry)
    } else complete = false
  })
  if (complete && bounds.min.x !== Infinity) return bounds
  return {
    min: { x: Math.min(bounds.min.x, root.box.min.x), y: Math.min(bounds.min.y, root.box.min.y) },
    max: { x: Math.max(bounds.max.x, root.box.max.x), y: Math.max(bounds.max.y, root.box.max.y) },
  }
}
