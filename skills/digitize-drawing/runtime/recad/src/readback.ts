import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'

const { AcDbDxfFiler } = createRequire(import.meta.url)('@mlightcad/data-model')

/** Internal verification evidence, never the MCDESIGN exchange payload.
 * Serialize each independently parsed record in isolation: the upstream full
 * database writer currently allocates colliding object handles. Consumers must
 * allocate fresh handles and compare geometry and GROUP membership explicitly.
 */
export function readbackSnapshot(db: any, sourceSha256: string, textSize: number) {
  const record = (item: any, type: string) => {
    item = item.xdtraceReadbackOriginal ?? item
    const filer = new AcDbDxfFiler({ database: db, precision: 16, version: 'AC1032' })
    const writeGroup = filer.writeGroup
    let inSubclass = false
    const attributesFollow = type === 'INSERT' && [...item.attributeIterator()].length > 0
    filer.writeGroup = function (code: number, value: unknown) {
      if (code === 100) inSubclass = true
      // The upstream base writer omits the extension-dictionary delimiters.
      // A tolerant reader sees the handle, but native CAD loses the reference.
      if (!inSubclass && code === 360) {
        writeGroup.call(this, 102, '{ACAD_XDICTIONARY')
        writeGroup.call(this, code, value)
        return writeGroup.call(this, 102, '}')
      }
      // The upstream writer emits attached ATTRIB records but omits the INSERT
      // sequence flag. Strict CAD readers silently discard those attributes.
      if (type === 'INSERT' && code === 100 && value === 'AcDbBlockReference') {
        writeGroup.call(
          this,
          code,
          item.columnCount > 1 || item.rowCount > 1 ? 'AcDbMInsertBlock' : value,
        )
        if (attributesFollow) writeGroup.call(this, 66, 1)
        return this
      }
      if (attributesFollow && code === 66) return this
      // Empty DXF string values are valid. Upstream changes them to literal
      // "0", corrupting empty TEXT, descriptions and absent BigFont names.
      if (value === '') {
        this._lines.push(String(code), '')
        return this
      }
      if (type === 'LAYER' && code === 62 && item.isOff) value = -Math.abs(Number(value))
      return writeGroup.call(this, code, value)
    }
    // The model serializes ByLayer as 255; DXF requires omission for inherited
    // alpha. ByBlock and explicit alpha retain their method bits.
    filer.writeTransparency = (value: any, code = 440) => {
      if (!value || value.isByLayer) return filer
      if (value.isByBlock) return filer.writeInt32(code, 0x01000000)
      if (value.isByAlpha) return filer.writeInt32(code, 0x02000000 | value.alpha)
      throw new CadError('READBACK_TRANSPARENCY', '无法读取透明度')
    }
    filer.writeStart(type)
    item.dxfOut(filer, true)
    if (filer.filerStatus)
      throw new CadError('READBACK_RECORD', '无法提取独立读取记录：' + item.objectId)
    return { handle: String(item.objectId).toUpperCase(), type, dxf: filer.toString() }
  }
  const blocks = [...db.tables.blockTable.newIterator()]
  const model = db.tables.blockTable.modelSpace
  const modelRecords = [...model.newIterator()]
  const definitions = blocks.filter(
    (block: any) => block !== model && !block.name.toUpperCase().startsWith('*PAPER_SPACE'),
  )
  for (const block of blocks) {
    if (block.name.toUpperCase().startsWith('*PAPER_SPACE') && [...block.newIterator()].length)
      throw new CadError('READBACK_LAYOUT', '最终二维交付不能包含未映射的图纸空间实体')
    if (block.isXref || block.isUnresolvedXref)
      throw new CadError('READBACK_XREF', '最终交付必须自包含，不能引用外部图纸')
  }
  return {
    format: 'XDTrace.RecadReadback',
    version: 1,
    sourceSha256,
    header: {
      $INSUNITS: db.insunits,
      $LTSCALE: db.ltscale,
      $PDMODE: db.pdmode,
      $PDSIZE: db.pdsize,
      $LWDISPLAY: db.lwdisplay,
      $TEXTSIZE: textSize,
    },
    entities: modelRecords.map((item: any) => record(item, item.dxfTypeName)),
    blocks: definitions.map((block: any) => ({
      name: block.name,
      origin: { x: block.origin.x, y: block.origin.y, z: block.origin.z },
      entities: [...block.newIterator()].map((item: any) => record(item, item.dxfTypeName)),
    })),
    tables: {
      layers: [...db.tables.layerTable.newIterator()].map((item: any) => record(item, 'LAYER')),
      linetypes: [...db.tables.linetypeTable.newIterator()].map((item: any) =>
        record(item, 'LTYPE'),
      ),
      styles: [...db.tables.textStyleTable.newIterator()].map((item: any) => record(item, 'STYLE')),
    },
    groups: [...db.objects.group.entries()].map(([name, group]: any) => ({
      ...record(group, 'GROUP'),
      name,
      description: group.name,
      selectable: !!group.selectable,
      handles: [...group.entityIds].map((id: any) => String(id).toUpperCase()),
    })),
  }
}
