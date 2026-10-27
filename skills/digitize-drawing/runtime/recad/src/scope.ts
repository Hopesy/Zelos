import { CadError } from './contracts.ts'
import { createRequire } from 'node:module'
import { arrayLayout, arrayOffset } from './block-array.ts'
const { AcGeMatrix3d } = createRequire(import.meta.url)('@mlightcad/data-model')

export function hasPlotContent(entity: any, inBlock = false) {
  if (entity.isInvisible || entity.visibility === false) return false
  return (
    !['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'].includes(entity.dxfTypeName) ||
    String(
      entity.xdtraceMText?.text ||
        entity.textString ||
        entity.contents ||
        (!inBlock && entity.dxfTypeName === 'ATTDEF' ? entity.tag : '') ||
        '',
    ).trim().length > 0
  )
}

/** Walk actual model instances; an unused block/table entry cannot veto a plot.
 * The same block may be visible on one INSERT layer and hidden on another. */
export function modelScope(db: any) {
  const layers = new Map<string, any>(
    [...db.tables.layerTable.newIterator()].map((l: any) => [l.name.toLowerCase(), l]),
  )
  const records = new Set<any>(),
    blocks = new Set<any>(),
    lineTypes = new Set<string>()
  const contexts = new Set<string>()
  const visibleLayer = (name: string) => {
    const layer = layers.get(name.toLowerCase())
    return !layer?.isOff && !layer?.isFrozen && layer?.isPlottable !== false
  }
  function visit(
    block: any,
    inherited = '0',
    inheritedLine = 'Continuous',
    chain = new Set<string>(),
  ) {
    if (chain.has(block.objectId) || chain.size >= 64)
      throw new CadError('BLOCK_RECURSION', '块引用循环或嵌套深度超过 64')
    blocks.add(block)
    const key = block.objectId + ':' + inherited + ':' + inheritedLine
    if (contexts.has(key)) return
    contexts.add(key)
    const next = new Set(chain).add(block.objectId)
    for (const entity of block.newIterator()) {
      if (
        block !== db.tables.blockTable.modelSpace &&
        entity.dxfTypeName === 'ATTDEF' &&
        !entity.isConst
      )
        continue
      const layer = entity.layer === '0' ? inherited : entity.layer
      if (
        !hasPlotContent(entity, block !== db.tables.blockTable.modelSpace) ||
        !visibleLayer(layer)
      )
        continue
      records.add(entity)
      let line = String(entity.lineType || 'ByLayer')
      if (line.toLowerCase() === 'bylayer')
        line = layers.get(layer.toLowerCase())?.linetype || 'Continuous'
      if (line.toLowerCase() === 'byblock') line = inheritedLine
      lineTypes.add(line.toLowerCase())
      if (entity.dxfTypeName === 'INSERT') {
        for (const attribute of entity.attributeIterator()) {
          const attrLayer = attribute.layer === '0' ? layer : attribute.layer
          if (hasPlotContent(attribute) && visibleLayer(attrLayer)) records.add(attribute)
        }
        const child = entity.drawableBlockTableRecord || entity.blockTableRecord
        if (!child) throw new CadError('BLOCK_MISSING', '块定义缺失：' + entity.blockName)
        visit(child, layer, line, next)
      } else if (entity.dxfTypeName === 'DIMENSION') {
        const child = entity.dimBlockId && db.tables.blockTable.getAt(entity.dimBlockId)
        if (!child)
          throw new CadError('DIMENSION_BLOCK', '标注缺少可重放的图形块', {
            handle: entity.objectId,
          })
        visit(child, layer, line, next)
      }
    }
  }
  visit(db.tables.blockTable.modelSpace)
  return { records: [...records], blocks: [...blocks], lineTypes, visibleLayer }
}

/** Per-instance diagnostic bounds. Never union unused ATTDEF, empty text or a
 * block's unfiltered extents; those can be thousands of units outside its ink. */
export function modelPlotBounds(db: any, visibleLayer: (name: string) => boolean) {
  const bounds = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } }
  const invalid: string[] = []
  let count = 0
  function visit(entity: any, matrix: any, inherited: string, depth: number, inBlock: boolean) {
    if (++count > 1_000_000 || depth > 64)
      throw new CadError('BOUNDS_LIMIT', '模型实例数量或深度超过限制')
    const layer = entity.layer === '0' ? inherited : entity.layer
    if (
      !hasPlotContent(entity, inBlock) ||
      !visibleLayer(layer) ||
      (inBlock && entity.dxfTypeName === 'ATTDEF' && !entity.isConst)
    )
      return
    if (entity.dxfTypeName === 'INSERT') {
      const child = entity.drawableBlockTableRecord || entity.blockTableRecord
      if (!child) {
        invalid.push(entity.objectId)
        return
      }
      const normal = new AcGeMatrix3d().setFromExtrusionDirection(entity.normal)
      const insertion = new AcGeMatrix3d().multiplyMatrices(normal, entity.blockTransform)
      const layout = arrayLayout(entity)
      for (let row = 0; row < layout.rows; row++)
        for (let col = 0; col < layout.columns; col++) {
          if (++count > 1_000_000) throw new CadError('BOUNDS_LIMIT', '模型实例数量超过限制')
          const offset = arrayOffset(entity, col, row)
          const instance = new AcGeMatrix3d().copy(matrix).multiply(offset).multiply(insertion)
          for (const item of child.newIterator()) visit(item, instance, layer, depth + 1, true)
          // Attributes are stored in the parent's coordinates, then repeated
          // at each array offset without applying the block scale again.
          for (const attribute of entity.attributeIterator())
            visit(attribute, matrix.clone().multiply(offset), layer, depth + 1, false)
        }
      return
    }
    if (entity.dxfTypeName === 'DIMENSION') {
      const child = db.tables.blockTable.getAt(entity.dimBlockId)
      if (!child) {
        invalid.push(entity.objectId)
        return
      }
      for (const item of child.newIterator()) visit(item, matrix, layer, depth + 1, true)
      return
    }
    try {
      const box = entity.geometricExtents.clone().applyMatrix4(matrix)
      const min = box.min || box.minPoint,
        max = box.max || box.maxPoint
      if (![min.x, min.y, max.x, max.y].every(Number.isFinite) || min.x > max.x || min.y > max.y)
        throw new Error('invalid bounds')
      bounds.min.x = Math.min(bounds.min.x, min.x)
      bounds.min.y = Math.min(bounds.min.y, min.y)
      bounds.max.x = Math.max(bounds.max.x, max.x)
      bounds.max.y = Math.max(bounds.max.y, max.y)
    } catch {
      invalid.push(entity.objectId)
    }
  }
  for (const entity of db.tables.blockTable.modelSpace.newIterator())
    visit(entity, new AcGeMatrix3d(), '0', 0, false)
  return { bounds: Number.isFinite(bounds.min.x) ? bounds : null, invalid }
}
