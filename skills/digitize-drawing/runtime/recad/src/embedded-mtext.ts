import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
import { adaptTextMasks } from './text-mask.ts'
const { AcDbMText } = createRequire(import.meta.url)('@mlightcad/data-model')

/** Use the same verified MTEXT layout for an attribute's embedded object.
 * The transient object is never inserted into the drawing or GROUP tables. */
export function adaptEmbeddedMText(records: any[]) {
  const adapted: { handle: string; columnType: number; maskFlags: number }[] = []
  for (const entity of records) {
    const data = entity.xdtraceMText
    if (!data) continue
    if (
      typeof data.text !== 'string' ||
      ![
        data.height,
        data.width,
        data.position?.x,
        data.position?.y,
        data.directionVector?.x,
        data.directionVector?.y,
      ].every(Number.isFinite) ||
      data.height <= 0 ||
      data.width < 0 ||
      Math.hypot(data.directionVector.x, data.directionVector.y) < 1e-12
    )
      throw new CadError('ATTRIBUTE_MTEXT', '多行属性排版字段不完整', { handle: entity.objectId })
    const style = entity.database.tables.textStyleTable.getAt(data.styleName)
    if (!style)
      throw new CadError('ATTRIBUTE_MTEXT_STYLE', '多行属性文字样式缺失：' + data.styleName)
    if (data.columnType && !data.columns)
      throw new CadError('TEXT_COLUMNS_SOURCE', '多行属性缺少完整分栏程序')
    const normal = data.normal ?? { x: 0, y: 0, z: 1 }
    if (
      ![normal.x, normal.y, normal.z].every(Number.isFinite) ||
      Math.abs(normal.x) > 1e-9 ||
      Math.abs(normal.y) > 1e-9 ||
      Math.abs(normal.z - 1) > 1e-9
    )
      throw new CadError('TEXT_LAYOUT_UNSUPPORTED', '多行属性仅支持 +Z 平面法向')
    const mtext = new AcDbMText()
    Object.defineProperty(mtext, 'objectId', { value: entity.objectId })
    mtext.database = entity.database
    mtext.ownerId = entity.ownerId
    mtext.contents = data.text
    mtext.height = data.height
    mtext.width = data.width
    mtext.location = data.position
    mtext.direction = data.directionVector
    mtext.normal = normal
    mtext.rotation = Math.atan2(data.directionVector.y, data.directionVector.x)
    mtext.attachmentPoint = data.attachmentPoint
    mtext.drawingDirection = data.drawingDirection
    mtext.lineSpacingStyle = data.lineSpaceStyle
    mtext.lineSpacingFactor = data.lineSpaceFactor
    mtext.styleName = data.styleName
    mtext.getTextStyle = () => style.textStyle
    const mask = data.mask ?? { flags: data.backgroundFill || 0, scale: 1.5, transparency: 0 }
    adaptTextMasks(
      [mtext],
      new Map([
        [
          String(mtext.objectId).toUpperCase(),
          {
            ...mask,
            normal: data.normal,
            direction: data.directionVector,
            columns: data.columns,
          },
        ],
      ]),
    )
    entity.subWorldDraw = (renderer: any, delay: any) => mtext.subWorldDraw(renderer, delay)
    const write = entity.dxfOutFields.bind(entity)
    entity.dxfOutFields = (filer: any) => {
      const group = filer.writeGroup
      let subclass = ''
      // AcDbText's group 73 is invalid in an attribute's text subclass. The
      // upstream attribute writer also confuses group 74 (alignment) with lock.
      filer.writeGroup = function (code: number, value: unknown) {
        if (code === 100) subclass = String(value)
        if (subclass === 'AcDbText' && code === 73) return this
        if (subclass === 'AcDbAttribute' || subclass === 'AcDbAttributeDefinition') return this
        return group.call(this, code, value)
      }
      try {
        write(filer)
      } finally {
        filer.writeGroup = group
      }
      const definition = entity.dxfTypeName === 'ATTDEF'
      filer.writeSubclassMarker(definition ? 'AcDbAttributeDefinition' : 'AcDbAttribute')
      filer.writeInt16(280, 0)
      if (definition) filer.writeString(3, entity.prompt ?? '')
      filer.writeString(2, entity.tag)
      filer.writeInt16(
        70,
        (entity.isInvisible ? 1 : 0) |
          (entity.isConst ? 2 : 0) |
          (entity.isVerifiable ? 4 : 0) |
          (entity.isPreset ? 8 : 0),
      )
      filer.writeInt16(73, entity.fieldLength ?? 0)
      filer.writeInt16(74, entity.verticalMode)
      filer.writeInt16(280, entity.lockPositionInBlock ? 1 : 0)
      filer.writeInt16(71, entity.dxfTypeName === 'ATTDEF' ? 4 : 2)
      filer.writeInt16(72, 0)
      if (entity.hasAlignmentPoint) filer.writePoint3d(11, entity.alignmentPoint)
      filer.writeString(101, 'Embedded Object')
      let mainText = false
      let columns = false
      const columnProgram: [number, unknown][] = []
      filer.writeGroup = function (code: number, value: unknown) {
        if (code === 100 && value === 'AcDbMText') {
          mainText = true
          return this
        }
        if (code === 101) {
          columns = true
          return this
        }
        if (columns) {
          columnProgram.push([code, value])
          return this
        }
        // Embedded attribute columns use the second Embedded Object program.
        if (mainText && !columns && [75, 76, 78, 79, 48, 49].includes(code)) return this
        if (mainText && code === 41 && data.columns) {
          group.call(this, code, value)
          return group.call(this, 46, data.columns.columnDefinedHeight)
        }
        return mainText ? group.call(this, code, value) : this
      }
      try {
        mtext.dxfOutFields(filer)
      } finally {
        filer.writeGroup = group
      }
      if (columnProgram.length) {
        filer.writeString(101, 'Embedded Object')
        // AutoCAD reads this embedded program in order, unlike normal entities.
        // Its reference rectangle spans the complete attribute, not one column.
        for (const code of [70, 10, 20, 30, 11, 21, 31, 40, 41, 42, 43, 71, 72, 44, 45, 73, 74, 46])
          for (const [key, value] of columnProgram)
            if (key === code)
              group.call(filer, key, key === 40 ? data.columns.columnTotalWidth : value)
      }
      return entity
    }
    adapted.push({
      handle: entity.objectId,
      columnType: data.columnType || 0,
      maskFlags: mask.flags,
    })
  }
  return adapted
}
