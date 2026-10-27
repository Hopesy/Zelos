import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
import type { MTextImportFields } from './text/imports.ts'
import { modelScope } from './scope.ts'
import { adaptTextMasks } from './text-mask.ts'
const { AcDbResultBuffer } = createRequire(import.meta.url)('@mlightcad/data-model')

export type LegacyTag = { code: number; value: any }
export interface LegacyColumns {
  tags: LegacyTag[]
  definedHeight: number
}
const names = ['ACAD_MTEXT_COLUMN_INFO', 'ACAD_MTEXT_COLUMNS', 'ACAD_MTEXT_DEFINED_HEIGHT']
function section(tags: LegacyTag[], name: string) {
  const begin = tags.flatMap((t, i) => (t.code === 1000 && t.value === name + '_BEGIN' ? [i] : []))
  const end = tags.flatMap((t, i) => (t.code === 1000 && t.value === name + '_END' ? [i] : []))
  if (!begin.length && !end.length) return undefined
  if (begin.length !== 1 || end.length !== 1 || end[0]! <= begin[0]!)
    throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏扩展数据区段不完整或重复：' + name)
  return { start: begin[0]!, end: end[0]!, tags: tags.slice(begin[0]! + 1, end[0]) }
}
const handle = (v: unknown) =>
  typeof v === 'bigint' ? v.toString(16).toUpperCase() : String(v).toUpperCase()

export function parseLegacyColumns(source: LegacyColumns) {
  const info = section(source.tags, names[0]!)
  if (!info) throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏缺少栏定义')
  const values = new Map<number, number>(),
    heights: number[] = []
  for (let i = 0; i < info.tags.length;) {
    const key = info.tags[i++],
      value = info.tags[i++]
    const code = Number(key?.value)
    const real = [48, 49].includes(code)
    if (
      key?.code !== 1070 ||
      ![75, 79, 76, 78, 48, 49, 50].includes(code) ||
      values.has(code) ||
      value?.code !== (real ? 1040 : 1070) ||
      !Number.isFinite(Number(value.value))
    )
      throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏字段类型、数量或取值无效')
    values.set(code, Number(value.value))
    if (code === 50) {
      const count = Number(value.value)
      if (!Number.isInteger(count) || count < 1 || count > 100)
        throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏高度数量无效')
      for (let n = 0; n < count; n++) {
        const tag = info.tags[i++]
        if (tag?.code !== 1040 || !Number.isFinite(Number(tag.value)))
          throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏高度记录缺失')
        heights.push(Number(tag.value))
      }
    }
  }
  const count = values.get(76)!,
    type = values.get(75)!,
    width = values.get(48)!,
    gutter = values.get(49)!
  if (
    ![75, 79, 76, 78, 48, 49].every((k) => values.has(k)) ||
    ![1, 2].includes(type) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 100 ||
    width <= 0 ||
    gutter < 0 ||
    ![0, 1].includes(values.get(79)!) ||
    ![0, 1].includes(values.get(78)!)
  )
    throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏定义无效')
  const links = section(source.tags, names[1]!)
  let handles: string[] | undefined
  if (links) {
    if (
      links.tags[0]?.code !== 1070 ||
      Number(links.tags[0].value) !== 47 ||
      links.tags[1]?.code !== 1070 ||
      Number(links.tags[1].value) !== count ||
      links.tags.slice(2).some((t) => t.code !== 1005 || !/^[0-9A-F]+$/.test(handle(t.value)))
    )
      throw new CadError('TEXT_COLUMNS_INVALID', '关联栏句柄列表无效')
    handles = links.tags.slice(2).map((t) => handle(t.value))
    if (handles.length !== count - 1 || new Set(handles).size !== handles.length)
      throw new CadError('TEXT_COLUMNS_REFERENCE', '关联栏数量不符或重复引用')
  }
  let height = source.definedHeight
  const heightSection = section(source.tags, names[2]!)
  if (heightSection) {
    if (
      heightSection.tags.length !== 2 ||
      heightSection.tags[0]?.code !== 1070 ||
      Number(heightSection.tags[0].value) !== 46 ||
      heightSection.tags[1]?.code !== 1040
    )
      throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏总高度字段无效')
    height = Number(heightSection.tags[1].value)
  }
  if (
    !Number.isFinite(height) ||
    height < 0 ||
    ((type === 1 || values.get(79)) && height <= 0) ||
    (type === 2 &&
      !values.get(79) &&
      (heights.length !== count || heights.slice(0, -1).some((h) => h <= 0)))
  )
    throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏高度程序无效')
  return {
    handles,
    columns: {
      columnType: type,
      columnCount: count,
      columnAutoHeight: !!values.get(79),
      columnFlowReversed: !!values.get(78),
      columnWidth: width,
      columnGutter: gutter,
      columnDefinedHeight: type === 2 && !values.get(79) ? 0 : height,
      columnTotalWidth: count * width + (count - 1) * gutter,
      columnTotalHeight: Math.max(height, ...heights),
      columnHeights: heights,
    },
  }
}

/** Normalize only complete, unambiguous linked programs in the in-memory CAD
 * database. Preserve original input bytes/hash; report every consumed handle.
 * The resulting parent uses the already verified R2018 column layout/writer. */
export function normalizeLegacyColumns(
  db: any,
  sources: Map<string, MTextImportFields>,
  readback: boolean,
) {
  const blocks: any[] = [...db.tables.blockTable.newIterator()]
  const rows = new Map<string, { entity: any; block: any }>()
  for (const block of blocks)
    for (const entity of block.newIterator()) rows.set(handle(entity.objectId), { entity, block })
  const active = new Set(
    (readback ? [...rows.values()].map((r) => r.entity) : modelScope(db).records).map((e: any) =>
      handle(e.objectId),
    ),
  )
  const consumed = new Set<string>(),
    parents = new Set<string>()
  const plans: {
    id: string
    row: { entity: any; block: any }
    links: string[]
    columns: any
    text: string
    source: MTextImportFields
  }[] = []
  for (const [id, source] of sources) {
    if (
      !active.has(id) &&
      !source.legacyColumns?.tags.some((t) => t.code === 1005 && active.has(handle(t.value)))
    )
      continue
    if (!source.legacyColumns || !section(source.legacyColumns.tags, names[1]!)) continue
    const { handles: links, columns } = parseLegacyColumns(source.legacyColumns)
    if (!active.has(id) && !links!.some((h) => active.has(h))) continue
    const row = rows.get(id)
    if (!row || row.entity.dxfTypeName !== 'MTEXT')
      throw new CadError('TEXT_COLUMNS_REFERENCE', '关联分栏主对象缺失', { handle: id })
    if (
      links!.includes(id) ||
      consumed.has(id) ||
      links!.some((h) => consumed.has(h) || parents.has(h))
    )
      throw new CadError('TEXT_COLUMNS_REFERENCE', '关联分栏存在循环或共享子栏', { handle: id })
    const p = row.entity.location,
      direction = source.direction ?? row.entity.direction
    const length = Math.hypot(direction.x, direction.y),
      sign = columns.columnFlowReversed ? -1 : 1
    if (!Number.isFinite(length) || length < 1e-9 || Math.abs(direction.z || 0) > 1e-9)
      throw new CadError('TEXT_COLUMNS_INVALID', '关联分栏方向无效')
    const texts = [String(row.entity.contents)]
    for (const [i, childId] of links!.entries()) {
      const child = rows.get(childId),
        childSource = sources.get(childId)
      if (
        !child ||
        child.block !== row.block ||
        child.entity.dxfTypeName !== 'MTEXT' ||
        !childSource ||
        (childSource.legacyColumns && section(childSource.legacyColumns.tags, names[1]!))
      )
        throw new CadError('TEXT_COLUMNS_REFERENCE', '关联栏缺失、跨块或又指向另一组栏', {
          handle: id,
          child: childId,
        })
      const q = child.entity.location,
        distance = sign * (i + 1) * (columns.columnWidth + columns.columnGutter)
      if (
        Math.hypot(
          q.x - p.x - (distance * direction.x) / length,
          q.y - p.y - (distance * direction.y) / length,
          q.z - p.z,
        ) > 1e-6
      )
        throw new CadError('TEXT_COLUMNS_PLACEMENT', '关联栏位置不符合源宽度和间隔', {
          handle: id,
          child: childId,
        })
      for (const key of [
        'layer',
        'styleName',
        'height',
        'lineSpacingStyle',
        'lineSpacingFactor',
        'drawingDirection',
        'visibility',
        'lineWeight',
        'lineType',
        'linetypeScale',
      ])
        if (child.entity[key] !== row.entity[key])
          throw new CadError('TEXT_COLUMNS_STYLE', '关联栏表现属性冲突', {
            handle: id,
            child: childId,
            field: key,
          })
      const childDirection = childSource.direction ?? child.entity.direction
      for (const axis of ['x', 'y', 'z'])
        if (Math.abs((childDirection[axis] || 0) - (direction[axis] || 0)) > 1e-6)
          throw new CadError('TEXT_COLUMNS_STYLE', '关联栏方向不一致', {
            handle: id,
            child: childId,
          })
      for (const axis of ['x', 'y', 'z'])
        if (Math.abs(child.entity.normal[axis] - row.entity.normal[axis]) > 1e-9)
          throw new CadError('TEXT_COLUMNS_STYLE', '关联栏法向不一致', {
            handle: id,
            child: childId,
          })
      for (const key of ['alpha', 'isByLayer', 'isByBlock'])
        if (child.entity.transparency[key] !== row.entity.transparency[key])
          throw new CadError('TEXT_COLUMNS_STYLE', '关联栏透明度冲突', {
            handle: id,
            child: childId,
          })
      for (const key of ['flags', 'rgb', 'aci', 'transparency'])
        if (childSource[key as keyof MTextImportFields] !== source[key as keyof MTextImportFields])
          throw new CadError('TEXT_COLUMNS_STYLE', '关联栏遮罩属性冲突', {
            handle: id,
            child: childId,
            field: key,
          })
      if (source.flags && Math.abs(source.scale - childSource.scale) > 1e-6)
        throw new CadError('TEXT_COLUMNS_STYLE', '关联栏遮罩比例冲突')
      if (
        child.entity.color.colorIndex !== row.entity.color.colorIndex ||
        child.entity.color.RGB !== row.entity.color.RGB
      )
        throw new CadError('TEXT_COLUMNS_STYLE', '关联栏颜色冲突')
      if (childSource.legacyColumns) {
        const childColumns = parseLegacyColumns(childSource.legacyColumns).columns
        for (const key of [
          'columnType',
          'columnCount',
          'columnWidth',
          'columnGutter',
          'columnAutoHeight',
          'columnFlowReversed',
        ])
          if ((columns as any)[key] !== (childColumns as any)[key])
            throw new CadError('TEXT_COLUMNS_INVALID', '关联栏定义与主栏冲突', {
              handle: id,
              child: childId,
              field: key,
            })
      }
      texts.push(String(child.entity.contents))
      consumed.add(childId)
    }
    parents.add(id)
    const text =
      columns.columnType === 1
        ? texts
            .map((value, i) => (i === texts.length - 1 ? value : stripColumnBreak(value)))
            .join('\\N')
        : texts.join('')
    plans.push({ id, row, links: links!, columns, text, source })
  }
  for (const [id, source] of sources)
    if (source.legacyColumns && active.has(id) && !parents.has(id) && !consumed.has(id))
      throw new CadError('TEXT_COLUMNS_REFERENCE', '关联分栏缺少主栏或完整链接列表', { handle: id })
  const grouped = new Set<string>()
  for (const [, group] of db.objects.group.entries())
    for (const id of group.entityIds) grouped.add(handle(id))
  const adaptations: {
    handle: string
    linkedHandles: string[]
    columnCount: number
    preservedReferences?: boolean
  }[] = []
  for (const { id, row, links, columns, text, source } of plans) {
    const preserve = links.some((child) => grouped.has(child))
    if (preserve) {
      // Keep the original independently parsed identities for GROUP/readback.
      // Only the live parent's drawing is normalized; children draw through it.
      for (const member of [id, ...links]) {
        const entity = rows.get(member)!.entity
        const original = entity.clonePreservingIdentity()
        const originalSource = structuredClone(sources.get(member)!)
        original.columnType = 0
        adaptTextMasks([original], new Map([[member, originalSource]]))
        if (originalSource.legacyColumns)
          original.annotationHeight = originalSource.legacyColumns.definedHeight
        entity.xdtraceReadbackOriginal = original
      }
    }
    row.entity.contents = text
    if (columns.columnFlowReversed) {
      const direction = source.direction ?? row.entity.direction,
        length = Math.hypot(direction.x, direction.y)
      const distance = (columns.columnCount - 1) * (columns.columnWidth + columns.columnGutter)
      row.entity.location.x -= (distance * direction.x) / length
      row.entity.location.y -= (distance * direction.y) / length
    }
    const removed = new Set<number>()
    for (const name of names) {
      const part = section(source.legacyColumns!.tags, name)
      if (part) for (let i = part.start; i <= part.end; i++) removed.add(i)
    }
    const rest = source.legacyColumns!.tags.filter((_, i) => !removed.has(i))
    row.entity.removeXData('ACAD')
    if (rest.length)
      row.entity.setXData(new AcDbResultBuffer([{ code: 1001, value: 'ACAD' }, ...rest]))
    source.columns = columns
    delete source.legacyColumns
    for (const child of links) {
      if (preserve) rows.get(child)!.entity.worldDraw = () => undefined
      else row.block.removeEntity(rows.get(child)!.entity.objectId)
    }
    adaptations.push({
      handle: id,
      linkedHandles: links,
      columnCount: columns.columnCount,
      ...(preserve ? { preservedReferences: true } : {}),
    })
  }
  return { consumed, adaptations }
}

function stripColumnBreak(value: string) {
  // A literal escaped backslash before P/N is text, not a paragraph break.
  if (!/[PN]$/.test(value)) return value
  let slashes = 0
  for (let i = value.length - 2; i >= 0 && value[i] === '\\'; i--) slashes++
  return slashes % 2 ? value.slice(0, -2) : value
}
