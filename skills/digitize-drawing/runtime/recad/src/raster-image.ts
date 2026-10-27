import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
const require = createRequire(import.meta.url)
const { AcPdfEntity } = require('@mlightcad/pdf-renderer')
const { AcGeMatrix3d } = require('@mlightcad/data-model')
type P = { x: number; y: number; z?: number }
export interface RasterSource {
  origin: P
  u: P
  v: P
  size: P
  clip: P[]
  clipType: number
  clipping: boolean
  clipMode: number
  visible: boolean
  brightness: number
  contrast: number
  fade: number
}
export function captureDwgImages(model: any, lib: any, pointer: number) {
  const out = new Map<string, RasterSource>()
  for (const e of [
    ...model.entities,
    ...model.tables.BLOCK_RECORD.entries.flatMap((b: any) => b.entities),
  ]) {
    if (e.type !== 'IMAGE') continue
    // IMAGE clip points are 2D. The upstream converter reads them as 3D.
    const obj = lib.dwg_resolve_handle(pointer, BigInt('0x' + e.handle)),
      tio = lib.dwg_object_to_entity_tio(obj)
    const ptr = lib.dwg_dynapi_entity_data(tio, 'clip_verts')
    const clip = ptr ? lib.dwg_ptr_to_point2d_array(ptr, e.countBoundaryPoints) : []
    out.set(String(e.handle).toUpperCase(), {
      origin: e.position,
      u: e.uPixel,
      v: e.vPixel,
      size: e.imageSize,
      clip,
      clipType: e.clippingBoundaryType,
      clipping: !!e.clipping && !!(e.flags & 4),
      clipMode: e.clipMode,
      visible: !!(e.flags & 1),
      brightness: e.brightness,
      contrast: e.contrast,
      fade: e.fade,
    })
  }
  return out
}

/** Keep the complete image affine matrix and clip path through PDF emission.
 * Upstream maps images to a two-corner AABB, losing rotation/mirroring/shear.
 * The hooks are pinned to pdf-renderer 1.7.4 and only live in an isolated worker. */
export function installRasterWriter() {
  const proto = AcPdfEntity.prototype
  if (proto.xdtraceRaster) return proto.xdtraceRaster as WeakMap<Uint8Array, P[][]>
  const clips = new WeakMap<Uint8Array, P[][]>()
  proto.xdtraceRaster = clips
  const paint = proto.paint
  proto.paint = function (context: any) {
    const writer = context.writer || context
    if (!writer.xdtraceRaster) installWriter(writer)
    return paint.call(this, context)
  }
  function installWriter(writer: any) {
    writer.xdtraceRaster = true
    const drawOps = writer.drawOps,
      drawImage = writer.drawEmbeddedImage
    writer.drawOps = function (ops: any[], map: any, matrix: any) {
      return drawOps.call(
        this,
        ops,
        (op: any) =>
          op.kind === 'image' && clips.has(op.bytes)
            ? { ...op, xdtraceMatrix: matrix }
            : map
              ? map(op)
              : op,
        matrix,
      )
    }
    writer.drawEmbeddedImage = function (op: any) {
      const clip = clips.get(op.bytes)
      if (!clip) return drawImage.call(this, op)
      const image = this._images.get(op.bytes)
      if (!image) throw new CadError('IMAGE_LOSS', '图片资源未嵌入 PDF')
      const m = op.xdtraceMatrix?.elements || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
      const values = [m[0], m[1], m[4], m[5], m[12], m[13]]
      const number = (x: number) => {
        if (!Number.isFinite(x)) throw new CadError('IMAGE_TRANSFORM', '图片变换包含非有限数')
        return String(Number(x.toFixed(10)))
      }
      let content = 'q ' + values.map(number).join(' ') + ' cm\n'
      for (const loop of clip) {
        if (loop.length < 3) throw new CadError('IMAGE_CLIP', '图片裁剪轮廓不足三个点')
        content +=
          loop.map((p, i) => number(p.x) + ' ' + number(p.y) + (i ? ' l' : ' m')).join('\n') +
          ' h\n'
      }
      if (clip.length) content += 'W* n\n'
      content += '/' + this.ensureImageName(image) + ' Do Q\n'
      this.push(content)
    }
  }
  return clips
}

export function adaptRasterImage(
  entity: any,
  raw: RasterSource,
  bytes: Uint8Array,
  format: string,
  clips: WeakMap<Uint8Array, P[][]>,
) {
  if (!raw) throw new CadError('IMAGE_SOURCE', '图片缺少源变换', { handle: entity.objectId })
  if (
    ![raw.size.x, raw.size.y, raw.u.x, raw.u.y, raw.v.x, raw.v.y, raw.origin.x, raw.origin.y].every(
      Number.isFinite,
    ) ||
    raw.size.x <= 0 ||
    raw.size.y <= 0 ||
    Math.abs(raw.u.x * raw.v.y - raw.u.y * raw.v.x) < 1e-12 ||
    Math.abs(raw.u.z || 0) > 1e-9 ||
    Math.abs(raw.v.z || 0) > 1e-9
  )
    throw new CadError('IMAGE_TRANSFORM', '图片尺寸、法向或变换无效')
  if (raw.brightness !== 50 || raw.contrast !== 50 || raw.fade !== 0)
    throw new CadError('IMAGE_ADJUSTMENT', '图片亮度、对比度和淡化需要显式转换')
  const full = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]
  let clip: P[][] = []
  if (raw.clipping) {
    let points = raw.clip.map((p) => ({ x: (p.x + 0.5) / raw.size.x, y: (p.y + 0.5) / raw.size.y }))
    if (raw.clipType === 1 && points.length === 2) {
      const a = points[0]!,
        b = points[1]!
      points = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }]
    }
    if (
      points.length < 3 ||
      points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
      ![0, 1].includes(raw.clipMode)
    )
      throw new CadError('IMAGE_CLIP', '图片裁剪轮廓或模式无效')
    clip = raw.clipMode === 1 ? [full, points] : [points]
  }
  clips.set(bytes, clip)
  const matrix = new AcGeMatrix3d().set(
    raw.u.x * raw.size.x,
    raw.v.x * raw.size.y,
    0,
    raw.origin.x,
    raw.u.y * raw.size.x,
    raw.v.y * raw.size.y,
    0,
    raw.origin.y,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  )
  entity.subWorldDraw = (renderer: any) => {
    if (!raw.visible) return renderer.group([])
    const image = new AcPdfEntity()
    image.addOp({ kind: 'image', bytes, format, x: 0, y: 0, width: 1, height: 1 })
    image.box.expandByPoint({ x: 0, y: 0 })
    image.box.expandByPoint({ x: 1, y: 1 })
    image.applyMatrix(matrix)
    return renderer.pushEntity(image)
  }
}
