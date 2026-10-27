import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
const { AcGeMatrix3d, AcGeVector3d, AcDbBlockReference, AcDbRenderingCache } = createRequire(
  import.meta.url,
)('@mlightcad/data-model')

/** INSERT spacing is in the rotated OCS, independent of block scale/basepoint.
 * Parent INSERT transforms apply later, including any nested nonuniform scale. */
export function arrayLayout(entity: any) {
  const columns = entity.columnCount ?? 1,
    rows = entity.rowCount ?? 1
  const dx = entity.columnSpacing ?? 0,
    dy = entity.rowSpacing ?? 0
  if (
    ![columns, rows].every((n) => Number.isInteger(n) && n >= 1) ||
    ![dx, dy, entity.rotation].every(Number.isFinite)
  )
    throw new CadError('BLOCK_ARRAY', '阵列行列数、间距或旋转无效')
  if (columns * rows > 100000) throw new CadError('BLOCK_ARRAY_LIMIT', '单个阵列超过 100000 个实例')
  return { columns, rows, dx, dy }
}

export function arrayOffset(entity: any, col: number, row: number) {
  const x = col * entity.columnSpacing,
    y = row * entity.rowSpacing
  const c = Math.cos(entity.rotation),
    s = Math.sin(entity.rotation)
  const offset = new AcGeVector3d(c * x - s * y, s * x + c * y, 0)
  const normal = new AcGeMatrix3d().setFromExtrusionDirection(entity.normal)
  offset.applyMatrix4(normal)
  return new AcGeMatrix3d().makeTranslation(offset.x, offset.y, offset.z)
}

let installed = false
export function installBlockArrayAdapter() {
  if (installed) return
  installed = true
  const original = AcDbBlockReference.prototype.subWorldDraw
  AcDbBlockReference.prototype.subWorldDraw = function (renderer: any) {
    const layout = arrayLayout(this)
    if (this.columnCount === 1 && this.rowCount === 1) return original.call(this, renderer)
    const block = this.drawableBlockTableRecord
    if (!block) return renderer.group([])
    const attrs = [...this.attributeIterator()]
      .filter((a: any) => !a.isInvisible)
      .map((a: any) => a.worldDraw(renderer))
      .filter(Boolean)
    const first = AcDbRenderingCache.instance.draw(
      renderer,
      block,
      this.resolvedColor,
      attrs,
      true,
      this.blockTransform,
      this.normal,
    )
    if (!first) return renderer.group([])
    const instances = []
    for (let row = 0; row < layout.rows; row++)
      for (let col = 0; col < layout.columns; col++) {
        const instance = first.fastDeepClone(false)
        instance.applyMatrix(arrayOffset(this, col, row))
        instances.push(instance)
      }
    return renderer.group(instances)
  }
}
