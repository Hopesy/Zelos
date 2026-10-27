import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
const require = createRequire(import.meta.url)
const { AcPdfEntity, AcPdfStyleUtil } = require('@mlightcad/pdf-renderer')
const { AcGeMatrix3d, AcCmColor } = require('@mlightcad/data-model')
import type { MTextImportFields } from './text/imports.ts'
import { adaptTextColumns } from './text-columns.ts'

/** The data-model reader retains MTEXT masks but omits them from subWorldDraw. */
export function adaptTextMasks(records: any[], sources: Map<string, MTextImportFields>) {
  const adapted: { handle: string; flags: number; rgb?: number }[] = []
  for (const entity of records) {
    if (entity.dxfTypeName !== 'MTEXT') continue
    const source = sources.get(String(entity.objectId).toUpperCase())
    if (!source)
      throw new CadError('MTEXT_SOURCE', '多行文字缺少源字段', { handle: entity.objectId })
    if (source.normal) entity.normal.copy(source.normal)
    if (source.direction) {
      entity.direction.copy(source.direction)
      entity.rotation = Math.atan2(source.direction.y, source.direction.x)
    }
    if (source.columns) Object.assign(entity, source.columns)
    if (entity.columnType) adaptTextColumns(entity, source.columns)
    if (!source.flags) continue
    if (source.flags & ~19 || !(source.flags & 17))
      throw new CadError('MTEXT_MASK_FLAGS', '多行文字遮罩标志无效', {
        handle: entity.objectId,
        flags: source.flags,
      })
    const n = entity.normal
    if (n && (Math.abs(n.x) > 1e-9 || Math.abs(n.y) > 1e-9 || Math.abs(n.z - 1) > 1e-9))
      throw new CadError('MTEXT_MASK_PLANE', '多行文字遮罩仅支持 +Z 平面')
    const padding = entity.height * (source.scale - 1)
    if (!Number.isFinite(padding) || padding < 0 || source.scale > 5)
      throw new CadError('MTEXT_MASK_SCALE', '多行文字遮罩边距无效', { handle: entity.objectId })
    const canvas = !!(source.flags & 2)
    let rgb = source.rgb
    if (!canvas && source.flags & 1 && rgb === undefined) {
      if (!source.aci || source.aci < 1 || source.aci > 255)
        throw new CadError('MTEXT_MASK_COLOR', '多行文字遮罩缺少明确颜色', {
          handle: entity.objectId,
        })
      const color = new AcCmColor()
      color.colorIndex = source.aci
      rgb = source.aci === 7 ? 0 : color.RGB
    }
    const transparency = source.transparency >>> 0
    // AcCmTransparency method 0/1 carries no alpha. Low bytes in those
    // legacy MTEXT 441 values are not alpha and must not reject the mask.
    // Autodesk documents 441 as unimplemented; retain the original field.
    if (transparency >>> 24 > 2) throw new CadError('MTEXT_MASK_TRANSPARENCY', '遮罩透明度编码无效')
    const opacity = transparency >>> 24 === 2 ? (transparency & 255) / 255 : 1
    // The upstream DXF writer reduces all masks to boolean flag 1 and puts
    // true-color into the ACI field. Retain exact source mask fields BEFORE
    // any Embedded Object column program in independent readback records.
    const write = entity.dxfOutFields.bind(entity)
    entity.dxfOutFields = (filer: any) => {
      const group = filer.writeGroup
      let embedded = false,
        emitted = false
      const flush = () => {
        if (emitted) return
        emitted = true
        for (const [code, value] of [
          [90, source.flags],
          [45, source.scale],
          [63, source.aci ?? (source.rgb === undefined ? 0 : 7)],
          [441, source.transparency],
        ])
          group.call(filer, code, value)
        if (source.rgb !== undefined) group.call(filer, 421, source.rgb)
      }
      filer.writeGroup = function (code: number, value: unknown) {
        if (code === 101) {
          flush()
          embedded = true
        }
        if (!embedded && [90, 45, 63, 421, 431, 441].includes(code)) return this
        return group.call(this, code, value)
      }
      try {
        write(filer)
        flush()
        return entity
      } finally {
        filer.writeGroup = group
      }
    }
    const draw = entity.subWorldDraw.bind(entity)
    entity.subWorldDraw = (renderer: any, delay: any) => {
      const angle =
        entity.direction && Math.hypot(entity.direction.x, entity.direction.y) > 1e-9
          ? Math.atan2(entity.direction.y, entity.direction.x)
          : entity.rotation
      const originalRotation = entity.rotation,
        direction = entity.direction?.clone()
      let text: any
      try {
        entity.rotation = 0
        entity.direction?.set(1, 0, 0)
        text = draw(renderer, delay)
      } finally {
        entity.rotation = originalRotation
        if (direction) entity.direction.copy(direction)
      }
      if (!String(entity.contents).trim()) return text
      const box = text.box
      if (box.isEmpty()) throw new CadError('MTEXT_MASK_UNSETTLED', '遮罩文字尚未完成排版')
      const min = { x: box.min.x - padding, y: box.min.y - padding }
      const max = { x: box.max.x + padding, y: box.max.y + padding }
      // MTEXT masks cover the authored column, including its blank right side.
      const authoredWidth = entity.xdtraceColumns?.columnTotalWidth ?? entity.width
      if (authoredWidth > 0) {
        const horizontal = ((entity.attachmentPoint || 1) - 1) % 3
        const left = entity.location.x - (authoredWidth * horizontal) / 2
        min.x = Math.min(min.x, left - padding)
        max.x = Math.max(max.x, left + authoredWidth + padding)
      }
      const mask = new AcPdfEntity()
      const frames = text.xdtraceColumnFrames
        ? text.xdtraceColumnFrames.map((frame: any) => ({
            min: { x: frame.x - padding, y: frame.y - frame.height - padding },
            max: { x: frame.x + frame.width + padding, y: frame.y + padding },
          }))
        : [{ min, max }]
      for (const { min, max } of frames) {
        const corners = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }]
        if (source.flags & 1)
          mask.addOp({
            kind: 'fill',
            loops: [corners],
            style: {
              rgb: canvas
                ? { r: 1, g: 1, b: 1 }
                : {
                    r: ((rgb! >> 16) & 255) / 255,
                    g: ((rgb! >> 8) & 255) / 255,
                    b: (rgb! & 255) / 255,
                  },
              opacity,
              paperBackground: true,
            },
          })
        if (source.flags & 16)
          mask.addOp({
            kind: 'stroke',
            points: [...corners, min],
            style: AcPdfStyleUtil.strokeStyle(renderer.subEntityTraits, renderer.styleContext),
          })
        mask.box.expandByPoint(min)
        mask.box.expandByPoint(max)
      }
      const group = renderer.group([mask, text])
      const c = Math.cos(angle),
        s = Math.sin(angle),
        p = entity.location
      group.applyMatrix(
        new AcGeMatrix3d().set(
          c,
          -s,
          0,
          p.x - c * p.x + s * p.y,
          s,
          c,
          0,
          p.y - s * p.x - c * p.y,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
        ),
      )
      return group
    }
    adapted.push({ handle: entity.objectId, flags: source.flags, rgb })
  }
  return adapted
}
