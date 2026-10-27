import { CadError } from '../contracts.ts'
import type { LegacyColumns } from '../legacy-columns.ts'

export interface TextImportFields {
  thickness?: number
  alignmentPoint?: { x: number; y: number; z: number }
  generationFlag?: number
  normal?: { x: number; y: number; z: number }
  embeddedMText?: Record<string, any>
}

export interface MTextImportFields {
  flags: number
  scale: number
  rgb?: number
  aci?: number
  transparency: number
  direction?: { x: number; y: number; z: number }
  normal?: { x: number; y: number; z: number }
  columns?: Record<string, unknown>
  legacyColumns?: LegacyColumns
}

/** Preserve fields dropped by the pinned LibreDWG -> data-model converter. */
export function captureDwgText(model: any, lib?: any, pointer?: number) {
  const fields = new Map<string, TextImportFields>()
  const mtext = new Map<string, MTextImportFields>()
  const recovered: { handle: string; field: string; value: unknown }[] = []
  const warnings: { code: string; detail: unknown }[] = []
  const capture = (entities: any[]) => {
    for (const entity of entities) {
      if (entity.type === 'MTEXT') {
        const acadTags = (entity.xdata || [])
          .filter((app: any) => app.appName === 'ACAD')
          .flatMap((app: any) => app.value || [])
        const linkedColumns = acadTags.some(
          (tag: any) => tag.code === 1000 && tag.value === 'ACAD_MTEXT_COLUMN_INFO_BEGIN',
        )
        const obj = lib && pointer && lib.dwg_resolve_handle(pointer, BigInt('0x' + entity.handle))
        const tio = obj && lib.dwg_object_to_entity_tio(obj)
        const color = tio && lib.dwg_dynapi_entity_data(tio, 'bg_fill_color')
        mtext.set(String(entity.handle).toUpperCase(), {
          flags: entity.backgroundFill || 0,
          scale: entity.fillBoxScale ?? 1.5,
          // DWG CMC carries a method byte in the high RGB byte. ACI and
          // true-color must stay distinguishable until the print policy runs.
          rgb: color && color.rgb >>> 24 === 0xc2 ? color.rgb & 0xffffff : undefined,
          aci: color && color.rgb >>> 24 === 0xc3 ? color.rgb & 0xffff : color?.index,
          transparency: entity.backgroundFillTransparency || 0,
          direction: entity.direction,
          normal: entity.extrusionDirection,
          legacyColumns: linkedColumns
            ? { tags: acadTags, definedHeight: entity.rectHeight || 0 }
            : undefined,
          columns: {
            columnType: entity.columnType || 0,
            columnCount: entity.columnHeightCount || 0,
            columnFlowReversed: !!entity.columnFlowReversed,
            columnAutoHeight: !!entity.columnAutoHeight,
            columnWidth: entity.columnWidth || 0,
            columnGutter: entity.columnGutter || 0,
            columnHeights: entity.columnHeights || [],
            columnDefinedHeight: entity.rectHeight || 0,
            columnTotalWidth: entity.rectWidth || 0,
            columnTotalHeight: Math.max(entity.rectHeight || 0, ...(entity.columnHeights || [0])),
          },
        })
      }
      if (['TEXT', 'ATTRIB', 'ATTDEF'].includes(entity.type)) {
        const text = entity.type === 'TEXT' ? entity : entity.text
        // Some attribute STYLE references have not been resolved when the
        // upstream helper calls dwg_ref_get_object. Resolve from the source
        // handle while the native database is still alive; never guess a style.
        if (!text.styleName && lib && pointer) {
          const obj = lib.dwg_resolve_handle(pointer, BigInt('0x' + entity.handle))
          const tio = obj && lib.dwg_object_to_entity_tio(obj)
          const ref = tio && lib.dwg_dynapi_entity_data(tio, 'style')
          const style = ref && lib.dwg_ref_object(pointer, ref)
          const styleTio = style && lib.dwg_object_to_object_tio(style)
          const name = styleTio && lib.dwg_dynapi_entity_data(styleTio, 'name')
          if (typeof name !== 'string' || !name)
            warnings.push({
              code: 'DWG_TEXT_STYLE',
              detail: {
                handle: entity.handle,
                type: entity.type,
                message: 'DWG 文字样式引用无法解析',
              },
            })
          else {
            text.styleName = name
            recovered.push({ handle: entity.handle, field: 'styleName', value: name })
          }
        }
        if (entity.type === 'ATTDEF' && lib && pointer) {
          const obj = lib.dwg_resolve_handle(pointer, BigInt('0x' + entity.handle))
          const tio = obj && lib.dwg_object_to_entity_tio(obj)
          const value = tio && lib.dwg_dynapi_entity_data(tio, 'default_value')
          if (typeof value !== 'string')
            warnings.push({
              code: 'DWG_TEXT_VALUE',
              detail: { handle: entity.handle, message: 'DWG 属性默认文字无法读取' },
            })
          else if (text.text !== value) {
            text.text = value
            recovered.push({ handle: entity.handle, field: 'defaultValue', value })
          }
        }
        const p = entity.alignmentPoint ?? text.endPoint
        let embeddedMText: Record<string, any> | undefined
        if (entity.mtextFlag & 6) {
          if (!lib || !pointer) throw new CadError('ATTRIBUTE_MTEXT', '多行属性缺少原始数据库')
          const obj = lib.dwg_resolve_handle(pointer, BigInt('0x' + entity.handle))
          const tio = obj && lib.dwg_object_to_entity_tio(obj)
          const offset = tio && lib.dwg_dynapi_entity_field_offset(tio, 'mtext')
          if (!offset) throw new CadError('ATTRIBUTE_MTEXT', '多行属性缺少嵌入文字记录')
          const read = (key: string) =>
            lib.dwg_dynapi_subclass_data(tio + offset, 'AcDbMTextObjectEmbedded', key)
          const ref = read('style')
          const styleObj = ref && lib.dwg_ref_object(pointer, ref)
          const styleTio = styleObj && lib.dwg_object_to_object_tio(styleObj)
          const styleName = styleTio && lib.dwg_dynapi_entity_data(styleTio, 'name')
          if (!styleName)
            throw new CadError('ATTRIBUTE_MTEXT_STYLE', '多行属性文字样式引用无法解析')
          const color = read('bg_fill_color')
          const columnType = read('column_type') || 0
          const heightCount = read('num_column_heights') || 0
          if (!Number.isInteger(heightCount) || heightCount < 0 || heightCount > 100)
            throw new CadError('TEXT_COLUMNS_INVALID', '多行属性分栏高度数量无效')
          const heightsPtr = read('column_heights')
          const heights =
            heightCount && heightsPtr ? lib.dwg_ptr_to_double_array(heightsPtr, heightCount) : []
          embeddedMText = {
            text: read('text'),
            height: read('text_height'),
            width: read('rect_width'),
            position: read('ins_pt'),
            directionVector: read('x_axis_dir'),
            normal: read('extrusion'),
            attachmentPoint: read('attachment'),
            styleName,
            drawingDirection: read('flow_dir'),
            lineSpaceStyle: read('linespace_style'),
            lineSpaceFactor: read('linespace_factor'),
            columnType,
            backgroundFill: read('bg_fill_flag'),
            mask: {
              flags: read('bg_fill_flag') || 0,
              scale: read('bg_fill_scale') ?? 1.5,
              rgb: color && color.rgb >>> 24 === 0xc2 ? color.rgb & 0xffffff : undefined,
              aci: color && color.rgb >>> 24 === 0xc3 ? color.rgb & 0xffff : color?.index,
              transparency: read('bg_fill_trans') || 0,
            },
            columns: columnType
              ? {
                  columnType,
                  columnCount: columnType === 1 ? read('numfragments') : heightCount,
                  columnAutoHeight: !!read('auto_height'),
                  columnFlowReversed: !!read('flow_reversed'),
                  columnWidth: read('column_width'),
                  columnGutter: read('gutter'),
                  columnDefinedHeight: read('rect_height'),
                  columnTotalWidth: read('rect_width'),
                  columnTotalHeight: read('extents_height'),
                  columnHeights: heights,
                }
              : undefined,
          }
        }
        fields.set(String(entity.handle).toUpperCase(), {
          generationFlag: text.generationFlag ?? 0,
          normal: text.extrusionDirection,
          alignmentPoint: p ? { x: p.x, y: p.y, z: p.z ?? 0 } : undefined,
          embeddedMText,
        })
      }
      if (entity.type === 'INSERT') capture(entity.attribs || [])
    }
  }
  capture(model.entities)
  for (const block of model.tables.BLOCK_RECORD.entries) capture(block.entities)
  // convertEx can expose the same handle through modelspace, BLOCK_RECORD and
  // INSERT collections. Repair every object, but emit one diagnostic per field.
  const uniqueRecovered = [...new Map(recovered.map((v) => [v.handle + ':' + v.field, v])).values()]
  const uniqueWarnings = [
    ...new Map(warnings.map((v) => [v.code + ':' + JSON.stringify(v.detail), v])).values(),
  ]
  return { fields, mtext, recovered: uniqueRecovered, warnings: uniqueWarnings }
}

export function restoreTextImports(records: any[], fields: Map<string, TextImportFields>) {
  const adaptations: { handle: string; field: string; from: unknown; to: unknown }[] = []
  for (const entity of records) {
    const source = fields.get(String(entity.objectId).toUpperCase())
    if (!source) continue
    if (source.embeddedMText) entity.xdtraceMText = source.embeddedMText
    const change = (field: string, from: unknown, to: unknown) =>
      adaptations.push({ handle: entity.objectId, field, from, to })
    if (source.thickness !== undefined && source.thickness !== entity.thickness) {
      change('thickness', entity.thickness, source.thickness)
      entity.thickness = source.thickness
    }
    if (source.generationFlag !== undefined && source.generationFlag !== entity.generationFlag) {
      change('generationFlag', entity.generationFlag, source.generationFlag)
      entity.generationFlag = source.generationFlag
    }
    const p = source.alignmentPoint
    if (p && (entity.horizontalMode || entity.verticalMode)) {
      if (![p.x, p.y, p.z].every(Number.isFinite))
        throw new CadError('TEXT_ALIGNMENT', '文字对齐点无效')
      if (
        !entity.hasAlignmentPoint ||
        ['x', 'y', 'z'].some((k) => entity.alignmentPoint[k] !== p[k as keyof typeof p])
      ) {
        change(
          'alignmentPoint',
          {
            x: entity.alignmentPoint.x,
            y: entity.alignmentPoint.y,
            z: entity.alignmentPoint.z,
            present: entity.hasAlignmentPoint,
          },
          p,
        )
        entity.alignmentPoint.set(p.x, p.y, p.z)
        entity.hasAlignmentPoint = true
      }
    }
    if (source.normal) {
      const n = source.normal
      if (![n.x, n.y, n.z].every(Number.isFinite))
        throw new CadError('TEXT_ALIGNMENT', '文字法向无效')
      if (['x', 'y', 'z'].some((k) => entity.normal[k] !== n[k as keyof typeof n])) {
        change('normal', { x: entity.normal.x, y: entity.normal.y, z: entity.normal.z }, n)
        entity.normal.set(n.x, n.y, n.z)
      }
    }
  }
  return adaptations
}
