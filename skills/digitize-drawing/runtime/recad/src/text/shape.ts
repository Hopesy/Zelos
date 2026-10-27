import { createRequire } from 'node:module'
import { CadError } from '../contracts.ts'
import type { ShxFonts } from './fonts.ts'
const require = createRequire(import.meta.url)
const { AcPdfEntity, AcPdfStyleUtil } = require('@mlightcad/pdf-renderer')

export function renderShape(renderer: any, data: any, style: any, fonts: ShxFonts) {
  const n = data.directionVector
  if (n && (Math.abs(n.x) > 1e-9 || Math.abs(n.y) > 1e-9 || Math.abs(n.z - 1) > 1e-9))
    throw new CadError('SHAPE_PLANE', '形状仅支持 +Z 平面')
  const size = data.size,
    width = data.widthFactor ?? style?.widthFactor ?? 1
  const angle = data.rotation || 0,
    shear = Math.tan(((style?.obliqueAngle || 0) * Math.PI) / 180)
  if (
    ![size, width, angle, shear, data.position.x, data.position.y].every(Number.isFinite) ||
    size <= 0 ||
    width === 0
  )
    throw new CadError('SHAPE_TRANSFORM', '形状尺寸或变换无效')
  const shape = fonts.shape(data.name, data.shapeNumber, style?.font)
  const entity = new AcPdfEntity(),
    c = Math.cos(angle),
    s = Math.sin(angle)
  const stroke = AcPdfStyleUtil.strokeStyle(renderer.subEntityTraits, renderer.styleContext)
  for (const poly of shape.polylines) {
    if (poly.length < 2) continue
    const points = poly.map((p) => {
      const x = (p.x * width + p.y * shear) * size,
        y = p.y * size
      const q = { x: data.position.x + c * x - s * y, y: data.position.y + s * x + c * y }
      entity.box.expandByPoint(q)
      return q
    })
    entity.addOp({ kind: 'stroke', points, style: { ...stroke, dashArray: undefined } })
  }
  return renderer.pushEntity(entity)
}
