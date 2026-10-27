import { CadError } from './contracts.ts'
import type { TextInkBounds } from './text/ink-bounds.ts'
type P = { x: number; y: number }
const cross = (a: P, b: P) => a.x * b.y - a.y * b.x
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y })
const at = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
function parameters(a: P, b: P, c: P, d: P): number[] {
  const u = sub(b, a),
    v = sub(d, c),
    w = sub(c, a),
    det = cross(u, v)
  if (Math.abs(det) < 1e-12) {
    if (Math.abs(cross(w, u)) > 1e-9) return []
    const length = u.x * u.x + u.y * u.y
    return length
      ? [c, d]
          .map((p) => ((p.x - a.x) * u.x + (p.y - a.y) * u.y) / length)
          .filter((t) => t >= 0 && t <= 1)
      : []
  }
  const t = cross(w, v) / det,
    s = cross(w, u) / det
  return t >= -1e-10 && t <= 1 + 1e-10 && s >= -1e-10 && s <= 1 + 1e-10
    ? [Math.max(0, Math.min(1, t))]
    : []
}
function contains(p: P, polygon: P[]) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j]!,
      b = polygon[i]!
    if (
      Math.abs(cross(sub(p, a), sub(b, a))) < 1e-9 &&
      p.x >= Math.min(a.x, b.x) - 1e-9 &&
      p.x <= Math.max(a.x, b.x) + 1e-9 &&
      p.y >= Math.min(a.y, b.y) - 1e-9 &&
      p.y <= Math.max(a.y, b.y) + 1e-9
    )
      return true
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside
  }
  return inside
}
const edges = (points: P[]) => points.map((p, i) => [p, points[(i + 1) % points.length]!] as [P, P])
/** Extents after all ancestor block clips. Text and other specialized operations
 * keep their resource-aware bounds, but only for that drawable, so they cannot
 * restore invisible siblings to the result. PDF paths are never rewritten. */
export function clippedVectorBounds(root: any, textInk?: TextInkBounds) {
  const bounds = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } }
  let complete = true,
    work = 0
  const add = (p: P) => {
    bounds.min.x = Math.min(bounds.min.x, p.x)
    bounds.min.y = Math.min(bounds.min.y, p.y)
    bounds.max.x = Math.max(bounds.max.x, p.x)
    bounds.max.y = Math.max(bounds.max.y, p.y)
  }
  const step = () => {
    if (++work > 5_000_000) throw new CadError('BLOCK_CLIP_LIMIT', '裁剪边界测量复杂度超限')
  }
  const visit = (node: any, parent: any, clips: P[][]) => {
    if (!complete || !node.visible) return
    if (node.clipBox) {
      complete = false
      return
    }
    const matrix = node._matrix ? parent?.clone().multiply(node._matrix) || node._matrix : parent
    const map = (p: P): P => {
      const m = matrix?.elements
      return m ? { x: m[0] * p.x + m[4] * p.y + m[12], y: m[1] * p.x + m[5] * p.y + m[13] } : p
    }
    if (node.userData?.xdtraceBlockClip) clips = [...clips, node.userData.xdtraceBlockClip.map(map)]
    const within = (p: P) => clips.every((poly) => contains(p, poly))
    const clipEdges = clips.flatMap(edges)
    const segment = (a: P, b: P, accept = (p: P) => true) => {
      const ts = [0, 1]
      for (const [c, d] of clipEdges) {
        step()
        ts.push(...parameters(a, b, c, d))
      }
      ts.sort((a, b) => a - b)
      for (let i = 1; i < ts.length; i++) {
        const p = at(a, b, (ts[i - 1]! + ts[i]!) / 2)
        if (within(p) && accept(p)) {
          add(at(a, b, ts[i - 1]!))
          add(at(a, b, ts[i]!))
        }
      }
    }
    const area = (loops: P[][]) => {
      const fillEdges = loops.flatMap(edges)
      // Extrema of polygon intersection are original vertices or edge intersections.
      for (const [a, b] of fillEdges) segment(a, b)
      for (const [a, b] of clipEdges) {
        const ts = [0, 1]
        for (const [c, d] of fillEdges) {
          step()
          ts.push(...parameters(a, b, c, d))
        }
        ts.sort((a, b) => a - b)
        for (let i = 1; i < ts.length; i++) {
          const p = at(a, b, (ts[i - 1]! + ts[i]!) / 2)
          if (loops.filter((loop) => contains(p, loop)).length % 2)
            segment(at(a, b, ts[i - 1]!), at(a, b, ts[i]!))
        }
      }
    }
    let measuredFallback = false
    for (const op of node._ops) {
      if (op.kind === 'text' && textInk)
        for (const loop of textInk(op)) {
          // Same quantization guard as unclipped glyph ink. Intersect the guard
          // with the authored clip, never restore an unrelated cached root box.
          const guard = Math.abs(op.size) * 0.001
          const x1 = Math.min(...loop.map((p) => p.x)) - guard,
            y1 = Math.min(...loop.map((p) => p.y)) - guard
          const x2 = Math.max(...loop.map((p) => p.x)) + guard,
            y2 = Math.max(...loop.map((p) => p.y)) + guard
          area([
            [
              { x: x1, y: y1 },
              { x: x2, y: y1 },
              { x: x2, y: y2 },
              { x: x1, y: y2 },
            ].map(map),
          ])
        }
      else if (op.kind === 'stroke') {
        const ps = op.points.map(map)
        for (let i = 1; i < ps.length; i++) segment(ps[i - 1]!, ps[i]!)
        if (op.closed && ps.length > 2) segment(ps.at(-1)!, ps[0]!)
      } else if (op.kind === 'fill' || op.kind === 'gradient') {
        area(op.loops.map((p: P[]) => p.map(map)))
      } else if (op.kind === 'circle') {
        // Conservative affine circle bounds, limited to this operation.
        area([
          [
            { x: op.x - op.r, y: op.y - op.r },
            { x: op.x + op.r, y: op.y - op.r },
            { x: op.x + op.r, y: op.y + op.r },
            { x: op.x - op.r, y: op.y + op.r },
          ].map(map),
        ])
      } else if (op.kind === 'image') {
        // Keep the affine quadrilateral, not a repeatedly transformed AABB.
        // Alpha and IMAGE's own clip remain conservative within this quad.
        area([
          [
            { x: op.x, y: op.y },
            { x: op.x + op.width, y: op.y },
            { x: op.x + op.width, y: op.y + op.height },
            { x: op.x, y: op.y + op.height },
          ].map(map),
        ])
      } else if (!measuredFallback) {
        const { min, max } = node.box
        if (
          ![min.x, min.y, max.x, max.y].every(Number.isFinite) ||
          min.x > max.x ||
          min.y > max.y
        ) {
          // An unknown operation must never silently disappear from extents.
          complete = false
          break
        }
        // AcPdfEntity.applyMatrix recursively transforms descendant boxes.
        // This resource-aware box is already in drawing coordinates.
        area([[min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }]])
        measuredFallback = true
      }
    }
    for (let i = 0; i < node.childCount; i++) visit(node.childAt(i), matrix, clips)
  }
  visit(root, undefined, [])
  return complete ? bounds : root.box
}
