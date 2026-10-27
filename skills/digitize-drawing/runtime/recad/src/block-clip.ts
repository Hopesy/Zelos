import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
import { type BlockMetadata } from './block-metadata.ts'
const { AcPdfEntity } = createRequire(import.meta.url)('@mlightcad/pdf-renderer')
const { AcGeMatrix3d, AcGePoint3d } = createRequire(import.meta.url)('@mlightcad/data-model')
type P = { x: number; y: number }
export type BlockClip = {
  vertices: P[]
  count: number
  enabled: boolean
  front: boolean
  back: boolean
  normal: { x: number; y: number; z: number }
  origin: { x: number; y: number; z: number }
  inverse: number[]
  transform: number[]
  extended: boolean
  invalidFlags?: boolean
}
type Record = { type: string; pairs: { code: number; value: string }[] }
const key = (v: unknown) => String(v).toUpperCase()
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
const extension = (r: Record) => {
  const i = r.pairs.findIndex((p) => p.code === 102 && p.value === '{ACAD_XDICTIONARY')
  return i < 0 ? undefined : r.pairs[i + 1]?.code === 360 ? key(r.pairs[i + 1]!.value) : 'INVALID'
}

/** Follow the owning INSERT's dictionary. Unrelated spatial filters cannot
 * authorize an extension; extra programs remain unsupported. */
export function captureDxfBlockClips(records: Record[], filters = new Map<string, string>()) {
  const byId = new Map(records.map((r) => [key(r.pairs.find((p) => p.code === 5)?.value), r]))
  const only = (id: string | undefined, name: string) => {
    const r = id && byId.get(id)
    if (!r || r.type !== 'DICTIONARY') return undefined
    const names = r.pairs.filter((p) => p.code === 3)
    if (names.length !== 1 || names[0]!.value !== name) return undefined
    const i = r.pairs.indexOf(names[0]!)
    return [350, 360].includes(r.pairs[i + 1]?.code ?? -1) ? key(r.pairs[i + 1]!.value) : undefined
  }
  const result = new Map<string, BlockClip>()
  for (const r of records.filter((r) => r.type === 'INSERT')) {
    const id = only(
        filters.get(key(r.pairs.find((p) => p.code === 5)?.value)) ??
          only(extension(r), 'ACAD_FILTER'),
        'SPATIAL',
      ),
      sf = id && byId.get(id)
    if (!sf || sf.type !== 'SPATIAL_FILTER') continue
    const pairs = sf.pairs.slice(
      sf.pairs.findIndex((p) => p.code === 100 && p.value === 'AcDbSpatialFilter') + 1,
    )
    const number = (c: number, fallback = 0) =>
      Number(pairs.find((p) => p.code === c)?.value ?? fallback)
    const matrix = pairs.filter((p) => p.code === 40).map((p) => Number(p.value))
    result.set(key(r.pairs.find((p) => p.code === 5)?.value), {
      count: number(70),
      vertices: pairs.flatMap((p, i) =>
        p.code === 10
          ? [
              {
                x: Number(p.value),
                y: pairs[i + 1]?.code === 20 ? Number(pairs[i + 1]!.value) : NaN,
              },
            ]
          : [],
      ),
      enabled: !!number(71),
      front: !!number(72),
      back: !!number(73),
      origin: { x: number(11), y: number(21), z: number(31) },
      normal: { x: number(210), y: number(220), z: number(230, 1) },
      inverse: matrix.slice(-24, -12),
      transform: matrix.slice(-12),
      extended: !!extension(sf),
      invalidFlags:
        [71, 72, 73].some((c) => ![0, 1].includes(number(c))) || matrix.length !== 24 + number(72),
    })
  }
  return result
}

export function captureDwgBlockClips(
  model: any,
  extensions: Map<string, string>,
  extendedObjects: Set<string>,
  filters = new Map<string, string>(),
) {
  const dicts = new Map<string, any>(model.objects.DICTIONARY.map((d: any) => [key(d.handle), d]))
  const only = (id: string | undefined, name: string) => {
    const d = id && dicts.get(id),
      entries = d?.entries
    return entries && Object.keys(entries).length === 1 && entries[name]
      ? key(entries[name])
      : undefined
  }
  const result = new Map<string, BlockClip>()
  for (const [handle, extension] of extensions) {
    const id = only(filters.get(handle) ?? only(extension, 'ACAD_FILTER'), 'SPATIAL')
    const s = model.objects.SPATIAL_FILTER.find((s: any) => key(s.handle) === id)
    if (!s) continue
    result.set(handle, {
      vertices: s.vertices,
      count: s.numberOfPointsOnClipBoundary,
      enabled: s.clipBoundaryVisible,
      front: s.frontClippingPlaneFlag,
      back: s.backClippingPlaneFlag,
      normal: s.extrusionDirection,
      origin: s.origin,
      inverse: s.invertBlockMatrix,
      transform: s.matrix,
      extended: extendedObjects.has(key(s.handle)),
    })
  }
  return result
}

export function blockClipPolygon(raw: BlockClip): P[] {
  const fail = (message: string): never => {
    throw new CadError('BLOCK_CLIP', message)
  }
  if (raw.extended) fail('反向裁剪或其他空间过滤器扩展尚未核验')
  if (raw.invalidFlags) fail('块裁剪标志或矩阵长度无效')
  if (raw.front || raw.back) fail('块裁剪的前后深度平面尚未支持')
  if (
    !raw.normal ||
    !Object.values(raw.normal).every(Number.isFinite) ||
    Math.abs(raw.normal.x) > 1e-9 ||
    Math.abs(raw.normal.y) > 1e-9 ||
    Math.abs(raw.normal.z - 1) > 1e-9 ||
    !raw.origin ||
    Object.values(raw.origin).some((v) => !Number.isFinite(v) || Math.abs(v) > 1e-9)
  )
    fail('块裁剪仅支持原点为零、正 Z 法向的二维边界')
  if (
    raw.inverse.length !== 12 ||
    raw.transform.length !== 12 ||
    [...raw.inverse, ...raw.transform].some((v) => !Number.isFinite(v)) ||
    raw.transform.some((v, i) => Math.abs(v - identity[i]!) > 1e-9)
  )
    fail('块裁剪矩阵无效或尚未核验')
  const m = raw.inverse
  if (
    [m[2], m[6], m[8], m[9]].some((v) => Math.abs(v!) > 1e-9) ||
    Math.abs(m[0]! * m[5]! - m[1]! * m[4]!) < 1e-12 ||
    Math.abs(m[10]! - 1) > 1e-9 ||
    Math.abs(m[11]!) > 1e-9
  )
    fail('块裁剪逆矩阵不是可逆二维变换')
  if (
    raw.count !== raw.vertices.length ||
    raw.count < 2 ||
    raw.count > 1024 ||
    raw.vertices.some((p) => ![p.x, p.y].every(Number.isFinite))
  )
    fail('块裁剪边界无效或超过 1024 个点')
  let p = raw.vertices.map((p) => ({ ...p }))
  if (p.length === 2) {
    const [a, b] = p as [P, P]
    p = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]
  }
  if (p.length > 3 && Math.hypot(p[0]!.x - p.at(-1)!.x, p[0]!.y - p.at(-1)!.y) < 1e-12) p.pop()
  p = p.map((p) => ({ x: m[0]! * p.x + m[1]! * p.y + m[3]!, y: m[4]! * p.x + m[5]! * p.y + m[7]! }))
  // Area is translation-invariant. Subtract a nearby origin before multiplying:
  // x*y at survey-scale coordinates can round a valid small polygon to zero.
  const anchor = p[0]!
  let area = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!,
      b = p[(i + 1) % p.length]!
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-12) fail('块裁剪包含零长度边')
    area += (a.x - anchor.x) * (b.y - anchor.y) - (a.y - anchor.y) * (b.x - anchor.x)
    for (let j = i + 2; j < p.length; j++) {
      if (i === 0 && j === p.length - 1) continue
      if (intersection(a, b, p[j]!, p[(j + 1) % p.length]!)) fail('块裁剪边界自交或重叠')
    }
  }
  if (!Number.isFinite(area) || Math.abs(area) < 1e-12) fail('块裁剪边界面积无效')
  return p
}
function intersection(a: P, b: P, c: P, d: P) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    ex = d.x - c.x,
    ey = d.y - c.y,
    det = dx * ey - dy * ex
  if (Math.abs(det) < 1e-12) {
    if (Math.abs((c.x - a.x) * dy - (c.y - a.y) * dx) > 1e-9) return false
    return (
      Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)) <=
        Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) + 1e-10 &&
      Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)) <=
        Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) + 1e-10
    )
  }
  const u = ((c.x - a.x) * ey - (c.y - a.y) * ex) / det,
    v = ((c.x - a.x) * dy - (c.y - a.y) * dx) / det
  return u >= -1e-10 && u <= 1 + 1e-10 && v >= -1e-10 && v <= 1 + 1e-10
}
const point = (p: P, m: any): P => {
  const v = new AcGePoint3d(p.x, p.y, 0)
  if (m) v.applyMatrix4(m)
  return { x: v.x, y: v.y }
}
function installClipPaint() {
  const proto = AcPdfEntity.prototype
  if (proto.xdtraceBlockClip) return
  proto.xdtraceBlockClip = true
  const paint = proto.paint
  proto.paint = function (context: any) {
    const polygon = this.userData?.xdtraceBlockClip as P[] | undefined
    if (!polygon) return paint.call(this, context)
    const ctx = 'drawOp' in context ? { writer: context } : context,
      writer = ctx.writer
    const matrix = this._matrix
      ? ctx.localToDrawing?.clone().multiply(this._matrix) || this._matrix
      : ctx.localToDrawing
    const points = polygon.map((p) => point(point(p, matrix), ctx.drawingRebase))
    const n = (v: number) => {
      if (!Number.isFinite(v)) throw new CadError('BLOCK_CLIP', '裁剪坐标不是有限数')
      return String(Number(v.toFixed(10)))
    }
    writer.save()
    try {
      writer.push(
        points.map((p, i) => `${n(p.x)} ${n(p.y)} ${i ? 'l' : 'm'}`).join('\n') + ' h W* n\n',
      )
      return paint.call(this, context)
    } finally {
      writer.restore()
    }
  }
}

/** Clipping is attached to the private drawable instance, never its cached block
 * definition. userData survives nested INSERT clones and composed transforms. */
export function adaptBlockClips(
  records: any[],
  clips: Map<string, BlockClip>,
  extended: Set<string>,
  frame: number,
  readback: boolean,
  metadata = new Map<string, BlockMetadata>(),
) {
  installClipPaint()
  const applied: string[] = []
  for (const entity of records) {
    const id = key(entity.objectId)
    if (entity.dxfTypeName !== 'INSERT' || !extended.has(id)) continue
    const raw = clips.get(id)
    const passive = metadata.get(id)
    if (passive && readback)
      throw new CadError(
        'READBACK_BLOCK_METADATA',
        '最终交付不能保留尚无法独立重放的业务扩展记录：' + id,
      )
    if (!raw && passive && !passive.filter) continue
    if (!raw) throw new CadError('BLOCK_EXTENSION', '块实例含尚未核验的扩展程序：' + id)
    if (readback)
      throw new CadError('READBACK_BLOCK_CLIP', '最终交付不能保留尚无法独立重放的块裁剪：' + id)
    const polygon = blockClipPolygon(raw)
    if (
      !entity.normal ||
      ![entity.normal.x, entity.normal.y, entity.normal.z].every(Number.isFinite) ||
      Math.abs(entity.normal.x) > 1e-9 ||
      Math.abs(entity.normal.y) > 1e-9 ||
      Math.abs(Math.abs(entity.normal.z) - 1) > 1e-9
    )
      throw new CadError('BLOCK_CLIP', '块裁剪不支持倾斜三维实例')
    if (![0, 2].includes(frame))
      throw new CadError('BLOCK_CLIP_FRAME', '块裁剪边界打印策略尚未核验')
    if (entity.columnCount !== 1 || entity.rowCount !== 1)
      throw new CadError('BLOCK_CLIP_ARRAY', '阵列块裁剪尚未独立核验')
    if (!raw.enabled) continue
    const original = entity.subWorldDraw
    entity.subWorldDraw = function (renderer: any) {
      const draw = original.call(this, renderer)
      if (!(draw instanceof AcPdfEntity)) return draw
      const full = new AcGeMatrix3d()
        .setFromExtrusionDirection(this.normal)
        .multiply(this.blockTransform)
      const local = draw._matrix ? draw._matrix.clone().invert().multiply(full) : full
      draw.userData = { ...draw.userData, xdtraceBlockClip: polygon.map((p) => point(p, local)) }
      // Keep a conservative clipped box for specialized text/image operations.
      const world = polygon.map((p) => point(p, full))
      draw.box.min.x = Math.max(draw.box.min.x, Math.min(...world.map((p) => p.x)))
      draw.box.min.y = Math.max(draw.box.min.y, Math.min(...world.map((p) => p.y)))
      draw.box.max.x = Math.min(draw.box.max.x, Math.max(...world.map((p) => p.x)))
      draw.box.max.y = Math.min(draw.box.max.y, Math.max(...world.map((p) => p.y)))
      return draw
    }
    applied.push(id)
  }
  return applied
}
