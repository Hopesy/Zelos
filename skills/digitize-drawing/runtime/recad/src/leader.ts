import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
const require = createRequire(import.meta.url)
const { AcPdfEntity, AcPdfStyleUtil } = require('@mlightcad/pdf-renderer')
const { AcCmColor } = require('@mlightcad/common')

/** Pinned upstream reads LEADER through an MTEXT style accessor, mistakes
 * arrowhead_type for arrowhead_on and drops the associated annotation handle. */
export function captureDwgLeaders(model: any, lib: any, pointer: number) {
  const rows = [
    ...model.entities,
    ...model.tables.BLOCK_RECORD.entries.flatMap((b: any) => b.entities || []),
  ]
  for (const e of rows) {
    if (e.type !== 'LEADER') continue
    // Upstream drops bigint-valued EED handles. DSTYLE needs their DXF hex strings.
    for (const app of e.xdata || [])
      for (const tag of app.value || [])
        if (tag.code === 1005 && typeof tag.value === 'bigint')
          tag.value = tag.value.toString(16).toUpperCase()
    const o = lib.dwg_resolve_handle(pointer, BigInt('0x' + e.handle))
    const tio = lib.dwg_object_to_entity_tio(o)
    const read = (name: string) => lib.dwg_dynapi_entity_data(tio, name)
    const style = lib.dwg_ref_object(pointer, read('dimstyle'))
    const name = style && lib.dwg_dynapi_entity_data(lib.dwg_object_to_object_tio(style), 'name')
    if (typeof name !== 'string' || !name)
      throw new CadError('LEADER_STYLE', '引线标注样式引用无法解析', { handle: e.handle })
    e.styleName = name
    e.isArrowheadEnabled = !!read('arrowhead_on')
    const annotation = read('associated_annotation')
    e.associatedAnnotation = annotation?.absolute_ref
      ? BigInt(annotation.absolute_ref).toString(16).toUpperCase()
      : ''
  }
}

const overrides = new Map<number, string>([
  [5, 'dimblkName'],
  [40, 'dimscale'],
  [41, 'dimasz'],
  [147, 'dimgap'],
  [77, 'dimtad'],
  [176, 'dimclrd'],
  [371, 'dimlwd'],
  [341, 'dimldrblk'],
  [342, 'dimblk'],
  [340, 'dimtxsty'],
  // These dimension-only fields do not change a saved LEADER path or its
  // separately saved annotation. Retain them without applying dimension logic.
  [6, 'dimblk1Name'],
  [7, 'dimblk2Name'],
  [42, 'dimexo'],
  [43, 'dimdli'],
  [44, 'dimexe'],
  [46, 'dimdle'],
  [49, 'dimfxl'],
  [140, 'dimtxt'],
  [172, 'dimtofl'],
  [177, 'dimclre'],
  [287, 'dimfit'],
  [290, 'dimfxlon'],
  [343, 'dimblk1'],
  [344, 'dimblk2'],
])
export function leaderOverrides(tags: { code: number; value: any }[]) {
  const start = tags.findIndex((p) => p.code === 1000 && p.value === 'DSTYLE')
  const values: Record<string, any> = {}
  if (start < 0) return values
  const fail = (): never => {
    throw new CadError('LEADER_STYLE', '引线 DSTYLE 覆盖项未完整支持')
  }
  if (tags[start + 1]?.code !== 1002 || tags[start + 1]?.value !== '{') fail()
  let i = start + 2
  for (; i < tags.length; i += 2) {
    const p = tags[i]!,
      value = tags[i + 1]
    if (p.code === 1002 && p.value === '}') return values
    const name = p.code === 1070 && overrides.get(Number(p.value))
    if (!name || !value || name in values) return fail()
    const reference = ['dimldrblk', 'dimblk', 'dimtxsty', 'dimblk1', 'dimblk2'].includes(name)
    if (
      name.endsWith('Name')
        ? value.code !== 1000
        : reference
          ? value.code !== 1005
          : ![1040, 1070].includes(value.code)
    )
      fail()
    if (reference && !/^[0-9a-f]+$/i.test(String(value.value))) fail()
    if (!reference && !name.endsWith('Name') && !Number.isFinite(value.value)) fail()
    values[name] = value.value
  }
  return fail()
}

/** Saved straight planar LEADER geometry; no guessed nearby text association.
 * Arrows and their style/override dimensions are emitted as real vector fills. */
export function adaptLeaders(records: any[], db: any) {
  const receipts: any[] = []
  for (const e of records) {
    if (e.dxfTypeName !== 'LEADER') continue
    const fail = (reason: string): never => {
      throw new CadError('LEADER_GEOMETRY', reason, { handle: e.objectId })
    }
    const vertices = Array.from({ length: e.numVertices }, (_, i) => e.vertexAt(i)) as any[]
    if (e.isSplined) fail('样条引线尚未验证')
    if (
      vertices.length < 2 ||
      vertices.some((p) => ![p.x, p.y, p.z].every(Number.isFinite)) ||
      vertices.some((p) => Math.abs(p.z - vertices[0].z) > 1e-8) ||
      Math.abs(e.normal.x) > 1e-8 ||
      Math.abs(e.normal.y) > 1e-8 ||
      Math.abs(Math.abs(e.normal.z) - 1) > 1e-8
    )
      fail('引线顶点或平面无效')
    const style = db.tables.dimStyleTable.getAt(e.dimensionStyle)
    if (!style) fail('引线样式未找到：' + e.dimensionStyle)
    const changes = leaderOverrides(e.getXData('ACAD')?.toArray() || [])
    const value = (key: string, fallback: any) => changes[key] ?? style[key] ?? fallback
    const scale = Number(value('dimscale', 1)),
      size = Number(value('dimasz', 2.5)) * (scale || 1)
    const arrowRef = changes.dimldrblk ?? changes.dimblk
    const arrow =
      arrowRef !== undefined
        ? String(arrowRef) === '0'
          ? ''
          : db.getObjectById(String(arrowRef))?.name
        : (changes.dimblkName ?? value('dimldrblk', ''))
    if (
      typeof arrow !== 'string' ||
      !['', '_CLOSEDFILLED', '_NONE', '_DOT', 'DOT'].includes(arrow.toUpperCase())
    )
      fail('自定义引线箭头尚未验证：' + arrow)
    if (![scale, size].every(Number.isFinite) || scale < 0 || size < 0) fail('引线箭头尺寸无效')
    const points = vertices.map((p) => ({ x: p.x, y: p.y }))
    if (e.annoType !== 3 && e.associatedAnnotation && !db.getObjectById(e.associatedAnnotation))
      fail('关联标注不存在')
    if (e.hasHookLine && e.annoType === 0 && value('dimtad', 0) !== 0) {
      const n = e.horizontalDirection,
        length = Number(e.textWidth) + Number(value('dimgap', 0.625)) * (scale || 1)
      const norm = Math.hypot(n.x, n.y),
        end = points.at(-1)!
      if (!Number.isFinite(length) || length < 0 || norm < 1e-12) fail('引线水平延伸无效')
      const sign = e.isHookLineSameDirection ? 1 : -1
      points.push({
        x: end.x + (sign * n.x * length) / norm,
        y: end.y + (sign * n.y * length) / norm,
      })
    }
    const tip = points[0]!,
      next = points.find((p) => Math.hypot(p.x - tip.x, p.y - tip.y) > 1e-12)
    if (!next) fail('引线没有有效线段')
    const distance = Math.hypot(next!.x - tip.x, next!.y - tip.y)
    const dx = (next!.x - tip.x) / distance,
      dy = (next!.y - tip.y) / distance
    const hasArrow = e.hasArrowHead && arrow.toUpperCase() !== '_NONE' && size > 0
    const dot = ['_DOT', 'DOT'].includes(arrow.toUpperCase())
    let dotRadius = 0.5
    if (dot) {
      const block = db.tables.blockTable.getAt(arrow)
      if (block) {
        const contents = [...block.newIterator()]
        const polyline = contents.find((p: any) => p.dxfTypeName === 'LWPOLYLINE')
        const vs = polyline?._geo?.vertices
        const width = polyline?.resolveConstantWidth()
        if (
          contents.length !== 2 ||
          !contents.some((p: any) => p.dxfTypeName === 'LINE') ||
          !polyline?.closed ||
          vs?.length !== 2 ||
          !(width > 0) ||
          vs.some((p: any) => Math.abs(Math.abs(p.bulge) - 1) > 1e-8) ||
          Math.hypot(vs[0].x + vs[1].x, vs[0].y + vs[1].y) > 1e-8 ||
          Math.abs(Math.hypot(vs[0].x - vs[1].x, vs[0].y - vs[1].y) - width) > 1e-8 ||
          Math.hypot(block.origin.x, block.origin.y) > 1e-8
        )
          fail('圆点箭头块的几何不符合实心圆定义：' + arrow)
        dotRadius = width
      } else if (arrow.toUpperCase() === 'DOT') fail('自定义圆点箭头块缺失')
    }
    const triangle =
      hasArrow && dot
        ? Array.from({ length: 96 }, (_, i) => ({
            x: tip.x + Math.cos((i * 2 * Math.PI) / 96) * size * dotRadius,
            y: tip.y + Math.sin((i * 2 * Math.PI) / 96) * size * dotRadius,
          }))
        : hasArrow
          ? [
              tip,
              { x: tip.x + dx * size - (dy * size) / 6, y: tip.y + dy * size + (dx * size) / 6 },
              { x: tip.x + dx * size + (dy * size) / 6, y: tip.y + dy * size - (dx * size) / 6 },
            ]
          : []
    // Keep the stem out of the pointed end of the filled triangle.
    const stem = points.map((p) => ({ ...p }))
    const trim = dot ? size * dotRadius : size
    if (hasArrow && distance > trim) stem[0] = { x: tip.x + dx * trim, y: tip.y + dy * trim }
    e.subWorldDraw = (renderer: any) => {
      const entity = new AcPdfEntity(),
        traits = renderer.subEntityTraits
      const savedColor = traits.color,
        savedWeight = traits.lineWeight
      try {
        const color = Number(value('dimclrd', 0))
        if (color > 0 && color < 256) {
          const c = new AcCmColor()
          c.colorIndex = color
          traits.color = c
        }
        const weight = Number(value('dimlwd', -2))
        if (weight >= 0) traits.lineWeight = weight
        const stroke = AcPdfStyleUtil.strokeStyle(traits, renderer.styleContext)
        entity.addOp({ kind: 'stroke', points: stem, style: stroke })
        if (triangle.length)
          entity.addOp({
            kind: 'fill',
            loops: [triangle],
            style: { rgb: stroke.rgb, opacity: stroke.opacity },
          })
        for (const p of [...points, ...triangle]) entity.box.expandByPoint(p)
      } finally {
        traits.color = savedColor
        traits.lineWeight = savedWeight
      }
      return renderer.pushEntity(entity)
    }
    receipts.push({
      handle: e.objectId,
      style: e.dimensionStyle,
      vertexCount: vertices.length,
      arrowEnabled: e.hasArrowHead,
      arrowSize: size,
      arrow,
      ...(dot ? { dotRadius: size * dotRadius } : {}),
      overrides: changes,
      annotation: e.associatedAnnotation,
      savedGeometry: true,
    })
  }
  return receipts
}
