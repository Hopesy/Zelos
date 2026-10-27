import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
import { installBlockArrayAdapter } from './block-array.ts'

const require = createRequire(import.meta.url)
const {
  AcDbDxfObjectsReader,
  AcDbGroup,
  AcDbHatch,
  AcDbMText,
  AcDbEntity,
  AcDbLayerTableRecord,
  AcDbAttribute,
  AcDbAttributeDefinition,
  AcDbLeader,
  AcDbFace,
} = require('@mlightcad/data-model')
const { AcCmColor } = require('@mlightcad/common')
let installed = false

/** Pinned 1.15.2 adapter. GROUP code 300 is a description, not its dictionary
 * name. Using it as a key overwrites unrelated groups with equal descriptions.
 * Resolve names from ACAD_GROUP after every group has been read by handle.
 */
export function installReaderAdapters() {
  if (installed) return
  installed = true
  installBlockArrayAdapter()
  // 2D wireframe projection of saved 3DFACE edges. Upstream allocates an index
  // pair even for invisible edges, producing spurious zero-length strokes at
  // vertex 0; its Float32 buffer also loses small edges at survey coordinates.
  AcDbFace.prototype.subWorldDraw = function (renderer: any) {
    const points = [0, 1, 2, 3].map((i) => this.getVertexAt(i))
    const coordinates = new Float64Array(points.flatMap((p) => [p.x, p.y, p.z]))
    if (!coordinates.every(Number.isFinite))
      throw new CadError('FACE_GEOMETRY', '3DFACE 顶点包含无效坐标：' + this.objectId)
    const indices: number[] = []
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4
      const a = points[i],
        b = points[next]
      if (this.isEdgeVisibleAt(i) && (a.x !== b.x || a.y !== b.y || a.z !== b.z))
        indices.push(i, next)
    }
    return renderer.lineSegments(coordinates, 3, new Uint16Array(indices))
  }
  const readLeader = AcDbLeader.prototype.dxfInFields
  AcDbLeader.prototype.dxfInFields = function (filer: any) {
    // Native DXF omits these defaults; the model constructor uses UI creation defaults.
    this.hasArrowHead = true
    this.hasHookLine = true
    this.isHookLineSameDirection = true
    this.textHeight = 1
    this.textWidth = 1
    this.byBlockColor = 7
    return readLeader.call(this, filer)
  }
  for (const Attribute of [AcDbAttribute, AcDbAttributeDefinition]) {
    const write = Attribute.prototype.dxfOutFields
    Attribute.prototype.dxfOutFields = function (filer: any) {
      const group = filer.writeGroup
      let subclass = ''
      filer.writeGroup = function (code: number, value: unknown) {
        if (code === 100) subclass = String(value)
        if (subclass === 'AcDbText' && code === 73) return this
        if (subclass === 'AcDbAttribute' || subclass === 'AcDbAttributeDefinition') return this
        return group.call(this, code, value)
      }
      try {
        write.call(this, filer)
      } finally {
        filer.writeGroup = group
      }
      // Ordinary attributes need the same strict grammar as embedded MTEXT.
      // 74 is vertical alignment; position locking is 280, not 74. Preserve
      // all four flags rather than writing only the invisible bit.
      const definition = this.dxfTypeName === 'ATTDEF'
      filer.writeSubclassMarker(definition ? 'AcDbAttributeDefinition' : 'AcDbAttribute')
      filer.writeInt16(280, 0)
      if (definition) filer.writeString(3, this.prompt ?? '')
      filer.writeString(2, this.tag)
      filer.writeInt16(
        70,
        (this.isInvisible ? 1 : 0) |
          (this.isConst ? 2 : 0) |
          (this.isVerifiable ? 4 : 0) |
          (this.isPreset ? 8 : 0),
      )
      filer.writeInt16(73, this.fieldLength ?? 0)
      filer.writeInt16(74, this.verticalMode)
      filer.writeInt16(280, this.lockPositionInBlock ? 1 : 0)
      return this
    }
  }
  const readLayer = AcDbLayerTableRecord.prototype.dxfInFields
  AcDbLayerTableRecord.prototype.dxfInFields = function (filer: any) {
    // An omitted group 370 means Default, not the model constructor's 0.01 mm.
    this.lineWeight = -3
    return readLayer.call(this, filer)
  }
  const readEntity = AcDbEntity.prototype.dxfInFields
  AcDbEntity.prototype.dxfInFields = function (filer: any) {
    if (filer.peekItem()?.code === 100) return readEntity.call(this, filer)
    const tags: any[] = []
    while (!filer.atEndOfObject && !filer.atEof && !filer.atExtendedData)
      tags.push(filer.readItem())
    if (tags.some((tag) => tag.code === 100)) {
      for (const tag of tags.reverse()) filer.pushBackItem(tag)
      return readEntity.call(this, filer)
    }
    // R12 has no subclass markers. Upstream's common-entity reader otherwise
    // consumes geometry as unknown properties, leaving derived objects empty.
    const common = new Set([
      8, 6, 48, 60, 62, 420, 370, 440, 67, 410, 92, 160, 310, 284, 347, 380, 390, 430,
    ])
    const geometry = tags.filter((tag) => !common.has(tag.code))
    const attribute = ['ATTRIB', 'ATTDEF'].includes(this.dxfTypeName)
    const attributeCodes = new Set([2, 70, 73, 74, ...(this.dxfTypeName === 'ATTDEF' ? [3] : [])])
    const ordered = attribute
      ? [
          ...geometry.filter((tag) => !attributeCodes.has(tag.code)),
          {
            code: 100,
            value: this.dxfTypeName === 'ATTDEF' ? 'AcDbAttributeDefinition' : 'AcDbAttribute',
          },
          ...geometry.filter((tag) => attributeCodes.has(tag.code)),
        ]
      : geometry
    for (const tag of ordered.reverse()) filer.pushBackItem(tag)
    filer.pushBackItem({ code: 100, value: 'XDTRACE_LEGACY_GEOMETRY' })
    for (const tag of tags.filter((tag) => common.has(tag.code)).reverse()) filer.pushBackItem(tag)
    readEntity.call(this, filer)
    const separator = filer.readItem()
    if (separator?.value !== 'XDTRACE_LEGACY_GEOMETRY')
      throw new CadError('INVALID_DXF', '旧版实体字段边界无效')
    return this
  }
  const readHatch = AcDbHatch.prototype.dxfInFields
  AcDbHatch.prototype.dxfInFields = function (filer: any) {
    // Otherwise HATCH.color returns a temporary HPCOLOR clone and the parser
    // writes explicit ACI/RGB into that clone, losing the source color.
    this.color = new AcCmColor().setByLayer()
    return readHatch.call(this, filer)
  }
  const readMText = AcDbMText.prototype.dxfInFields
  AcDbMText.prototype.dxfInFields = function (filer: any) {
    this.lineSpacingStyle = 1
    this.styleName = 'Standard'
    return readMText.call(this, filer)
  }
  const prototype = AcDbDxfObjectsReader.prototype
  const readObject = prototype.readObject
  const finish = prototype.finishNamedObjectDictionaries
  const pending = new WeakMap<object, any[]>()
  prototype.readObject = function (filer: any, type: string) {
    if (type !== 'GROUP') return readObject.call(this, filer, type)
    const group = new AcDbGroup()
    group.dxfIn(filer)
    const list = pending.get(this) ?? []
    if (list.some((item) => item.objectId === group.objectId))
      throw new CadError('GROUP_DUPLICATE', '重复的 GROUP 句柄')
    list.push(group)
    pending.set(this, list)
    this._db.objects.group.setAt('\u0000group:' + group.objectId, group)
  }
  prototype.finishNamedObjectDictionaries = function () {
    const dictionary = this._db.objects.group
    const setAt = dictionary.setAt
    dictionary.setAt = function (name: string, group: any) {
      const temporary = '\u0000group:' + group.objectId
      if (this._recordsByName.get(temporary) === group) {
        if (this._recordsByName.has(name))
          throw new CadError('GROUP_DICTIONARY', 'GROUP 名称重复：' + name)
        // Rename the index, not the object: setAt would allocate a new handle
        // when the same object is already stored in this dictionary.
        this._recordsByName.delete(temporary)
        this._recordsByName.set(name, group)
        return
      }
      return setAt.call(this, name, group)
    }
    try {
      finish.call(this)
    } finally {
      dictionary.setAt = setAt
    }
    for (const group of pending.get(this) ?? []) {
      const names = [...dictionary.entries()].filter(([, item]: any) => item === group)
      if (names.length !== 1 || names[0][0].startsWith('\u0000group:'))
        throw new CadError('GROUP_DICTIONARY', 'GROUP 名称缺失或具有多个归属：' + group.objectId)
    }
    pending.delete(this)
  }
}
