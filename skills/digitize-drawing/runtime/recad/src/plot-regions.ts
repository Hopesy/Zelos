import { collectedBounds } from './layout-bounds.ts'
import type { TextInkBounds } from './text/ink-bounds.ts'

type Box = { min: { x: number; y: number }; max: { x: number; y: number } }
const empty = (): Box => ({
  min: { x: Infinity, y: Infinity },
  max: { x: -Infinity, y: -Infinity },
})
function union(a: Box, b: Box) {
  a.min.x = Math.min(a.min.x, b.min.x)
  a.min.y = Math.min(a.min.y, b.min.y)
  a.max.x = Math.max(a.max.x, b.max.x)
  a.max.y = Math.max(a.max.y, b.max.y)
}
const valid = (b: Box) => [b.min.x, b.min.y, b.max.x, b.max.y].every(Number.isFinite)
function paper(window: Box) {
  const w = window.max.x - window.min.x,
    h = window.max.y - window.min.y
  const ratio = Math.max(w, h) / Math.min(w, h)
  const long = ratio > 3 ? Math.min(2389, 20 + 400 * ratio) : Math.min(1189, 20 + 821 * ratio)
  const short = 20 + (long - 20) / ratio
  return {
    paperWidthMm: Math.ceil(w >= h ? long : short),
    paperHeightMm: Math.ceil(w >= h ? short : long),
    window,
    dpi: 300,
    png: true,
    colorMode: 'monochrome' as const,
    marginsMm: { left: 10, right: 10, top: 10, bottom: 10 },
    scale: { mode: 'fit' as const },
  }
}

/** Suggestions, not inferred authored sheet frames. Every measured operation
 * belongs to a region; no remote geometry is discarded. Rasterize operation
 * bounds into a bounded grid so even a widely scattered INSERT can be split.
 * Clips/special operations conservatively keep their entire measured root. */
export function suggestPlotRegions(roots: any[], textInk: TextInkBounds, full: Box) {
  const size = Math.max(full.max.x - full.min.x, full.max.y - full.min.y) / 96
  const margin = Math.max(size * 0.02, 1e-6)
  const overview = paper({
    min: { x: full.min.x - margin, y: full.min.y - margin },
    max: { x: full.max.x + margin, y: full.max.y + margin },
  })
  if (!(size > 0) || !Number.isFinite(size)) return { overview, regions: [] }
  const boxes: Box[] = []
  const clipped = (n: any): boolean =>
    !!n.clipBox ||
    !!n.userData?.xdtraceBlockClip ||
    Array.from({ length: n.childCount }, (_, i) => n.childAt(i)).some(clipped)
  for (const root of roots) {
    if (clipped(root)) {
      const b = collectedBounds(root, textInk)
      if (valid(b)) boxes.push(b)
      continue
    }
    root.forEachWorldOp((op: any, matrix: any) => {
      const b = empty(),
        m = matrix?.elements
      const add = (p: { x: number; y: number }) => {
        const q = m ? { x: m[0] * p.x + m[4] * p.y + m[12], y: m[1] * p.x + m[5] * p.y + m[13] } : p
        union(b, { min: q, max: q })
      }
      if (op.kind === 'stroke') op.points.forEach(add)
      else if (op.kind === 'fill' || op.kind === 'gradient')
        op.loops.forEach((loop: any[]) => loop.forEach(add))
      else if (op.kind === 'text') textInk(op).forEach((loop) => loop.forEach(add))
      else if (op.kind === 'circle') {
        add({ x: op.x - op.r, y: op.y - op.r })
        add({ x: op.x + op.r, y: op.y - op.r })
        add({ x: op.x + op.r, y: op.y + op.r })
        add({ x: op.x - op.r, y: op.y + op.r })
      } else union(b, collectedBounds(root, textInk))
      if (valid(b)) boxes.push(b)
    })
  }
  // Refine tiny components after a distant object has forced a very coarse
  // grid. Keep both that distant content and the smaller local components.
  // Normal-sized components are not recursively split into individual glyphs.
  let work = 0
  const span = (b: Box) => Math.max(b.max.x - b.min.x, b.max.y - b.min.y)
  function cluster(input: Box[], frame: Box, depth = 0): Box[] | undefined {
    const size = span(frame) / 96
    if (!(size > 0)) return [frame]
    const cells = new Map<number, Box>(),
      columns = 100
    for (const b of input) {
      const x1 = Math.max(0, Math.min(97, Math.floor((b.min.x - frame.min.x) / size)))
      const y1 = Math.max(0, Math.min(97, Math.floor((b.min.y - frame.min.y) / size)))
      const x2 = Math.max(x1, Math.min(97, Math.floor((b.max.x - frame.min.x) / size)))
      const y2 = Math.max(y1, Math.min(97, Math.floor((b.max.y - frame.min.y) / size)))
      for (let y = y1; y <= y2; y++)
        for (let x = x1; x <= x2; x++) {
          if (++work > 2_000_000) return undefined
          const key = y * columns + x,
            cell = cells.get(key) || empty()
          union(cell, b)
          cells.set(key, cell)
        }
    }
    const regions: Box[] = []
    while (cells.size) {
      const seed = cells.keys().next().value!,
        queue = [seed],
        box = empty()
      union(box, cells.get(seed)!)
      cells.delete(seed)
      for (let i = 0; i < queue.length; i++) {
        const key = queue[i]!,
          x = key % columns,
          y = Math.floor(key / columns)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (x + dx < 0 || x + dx > 97 || y + dy < 0 || y + dy > 97) continue
            const id = (y + dy) * columns + x + dx,
              b = cells.get(id)
            if (b) {
              union(box, b)
              cells.delete(id)
              queue.push(id)
            }
          }
      }
      regions.push(box)
      if (regions.length > 32) return undefined
    }
    if (depth >= 4 || regions.length <= 1) return regions
    const refined: Box[] = []
    for (const region of regions) {
      if (span(region) > 0 && span(region) < 4 * size) {
        const members: Box[] = []
        for (const b of input) {
          if (++work > 2_000_000) return undefined
          if (
            b.min.x >= region.min.x &&
            b.min.y >= region.min.y &&
            b.max.x <= region.max.x &&
            b.max.y <= region.max.y
          )
            members.push(b)
        }
        const children = cluster(members, region, depth + 1)
        if (!children) return undefined
        refined.push(...children)
      } else refined.push(region)
      if (refined.length > 32) return undefined
    }
    return refined
  }
  const regions = cluster(boxes, full)
  if (!regions) return { overview, regions: [], reason: 'region-work-or-count-limit' }
  regions.sort((a, b) => b.max.y - a.max.y || a.min.x - b.min.x)
  return {
    overview,
    basis: 'All collected content; spatial regions are suggestions, not original sheet frames',
    regions: regions.map((b, i) => {
      const pad = Math.max(
        span(b) / 4800,
        Math.min(b.max.x - b.min.x, b.max.y - b.min.y) * 0.01,
        1e-6,
      )
      const window = {
        min: { x: b.min.x - pad, y: b.min.y - pad },
        max: { x: b.max.x + pad, y: b.max.y + pad },
      }
      return { id: i + 1, bounds: b, print: paper(window) }
    }),
  }
}
