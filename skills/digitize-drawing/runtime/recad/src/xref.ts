import { loadResourceManifest, validateXrefManifest } from './resource-manifest.ts'
import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { createRequire } from 'node:module'
import { CadError, resourceSchema } from './contracts.ts'
import { readDrawing, type Drawing } from './reader.ts'
import { modelScope } from './scope.ts'
import { referenceKey, resourceAlias, resourcePath } from './resource-path.ts'
const { AcDbBlockTableRecord, AcGePoint3d } = createRequire(import.meta.url)(
  '@mlightcad/data-model',
)
type Manifest = ReturnType<typeof resourceSchema.parse>
type Receipt = {
  parent?: string
  sourceName: string
  file?: string
  sha256?: string
  block: string
  status: 'loaded' | 'nested-overlay-skipped'
}
const key = (value: unknown) => String(value).toUpperCase()

/** Bind only inside the private worker database. All source files remain intact.
 * Never reuse cached xref geometry and never open sourceName on the host. */
export async function bindXrefs(root: Drawing, manifestFile?: string, readback = false) {
  const manifest = loadResourceManifest(manifestFile)
  validateXrefManifest(manifest)
  const receipts: Receipt[] = []
  let count = 0,
    entities = 0,
    totalBytes = 0
  const loaded = new Map<string, string>()
  if (readback) {
    const xrefs = [...root.db.tables.blockTable.newIterator()].filter((b: any) => b.isXref)
    if (xrefs.length)
      throw new CadError(
        'READBACK_XREF',
        '最终交付必须自包含，不能保留外部参照',
        xrefs.map((b: any) => b.name),
      )
    return receipts
  }
  async function visit(drawing: Drawing, parent: string | undefined, chain: Set<string>) {
    const db = drawing.db
    // Old cache entities are never authoritative; discard them before reachability.
    for (const b of db.tables.blockTable.newIterator())
      if (b.isXref) {
        b.removeEntity([...b.newIterator()].map((e: any) => e.objectId))
        // Source caches are replaced as a whole, including omitted cache entities.
        drawing.expected = drawing.expected.filter((e) => key(e.owner) !== key(b.objectId))
      }
    const targets = modelScope(db).blocks.filter((b: any) => b.isXref)
    if (
      (parent || targets.length) &&
      modelScope(db).records.some(
        (e: any) =>
          e.dxfTypeName === 'INSERT' &&
          drawing.extendedInserts.has(key(e.objectId)) &&
          !drawing.blockClips.has(key(e.objectId)) &&
          !(
            drawing.blockMetadata.has(key(e.objectId)) &&
            !drawing.blockMetadata.get(key(e.objectId))!.filter
          ),
      )
    )
      throw new CadError('XREF_EXTENSION', '含外部参照的模型有尚未核验的 INSERT 扩展程序或裁剪')
    for (const block of targets) {
      const receipt: Receipt = {
        parent,
        sourceName: block.pathName,
        block: block.name,
        status: 'loaded',
      }
      if (parent && block.isOverlayReference) {
        block.flags &= ~12
        receipt.status = 'nested-overlay-skipped'
        receipts.push(receipt)
        continue
      }
      const uses = modelScope(db).records.filter(
        (e: any) => e.dxfTypeName === 'INSERT' && e.blockName === block.name,
      )
      if (
        uses.some(
          (e: any) =>
            drawing.extendedInserts.has(key(e.objectId)) &&
            !drawing.blockClips.has(key(e.objectId)) &&
            !(
              drawing.blockMetadata.has(key(e.objectId)) &&
              !drawing.blockMetadata.get(key(e.objectId))!.filter
            ),
        )
      )
        throw new CadError(
          'XREF_EXTENSION',
          '外部参照实例含裁剪或其他扩展程序，尚未独立核验：' + block.name,
        )
      const entry = manifest.xrefs.find(
        (e) => e.parent === parent && referenceKey(e.sourceName) === referenceKey(block.pathName),
      )
      if (!entry)
        throw new CadError('XREF_MISSING', '未随附外部参照：' + block.pathName, {
          parent,
          block: block.name,
        })
      if (++count > 256 || chain.size > 16)
        throw new CadError('XREF_LIMIT', '外部参照实例超过 256 或嵌套超过 16 层')
      const file = resourcePath(path.dirname(manifestFile!), entry.file)
      if (!loaded.has(file)) {
        totalBytes += statSync(file).size
        if (totalBytes > 156 * 1024 * 1024)
          throw new CadError('XREF_LIMIT', '外部参照资源累计超过 156 MiB')
      }
      const child = await readDrawing(file)
      if (loaded.has(file) && loaded.get(file) !== child.sourceSha256)
        throw new CadError('RESOURCE_CHANGED', '处理期间外部参照发生变化：' + entry.file)
      loaded.set(file, child.sourceSha256)
      if (chain.has(child.sourcePath))
        throw new CadError('XREF_CYCLE', '外部参照形成循环：' + block.pathName, {
          parent,
          file: entry.file,
        })
      // These variables change reload semantics. Do not silently approximate them.
      if (
        ![0, 1].includes(drawing.xrefSettings.visretain) ||
        drawing.xrefSettings.override ||
        drawing.xrefSettings.visretainmode
      )
        throw new CadError('XREF_LAYER_POLICY', '尚未核验 XREFOVERRIDE/VISRETAINMODE 的非默认组合')
      scopeResources(child, entry.file, manifest)
      await visit(child, entry.file, new Set(chain).add(child.sourcePath))
      const size = [...child.db.tables.blockTable.newIterator()].reduce(
        (n: number, b: any) => n + [...b.newIterator()].length,
        0,
      )
      entities += size
      if (entities > 1_000_000) throw new CadError('XREF_LIMIT', '外部参照累计对象数超过一百万')
      importDrawing(drawing, child, block, !parent)
      block.flags &= ~12
      receipts.push({ ...receipt, file: entry.file, sha256: child.sourceSha256 })
    }
  }
  await visit(root, undefined, new Set([root.sourcePath]))
  for (const [file, hash] of loaded)
    if (createHash('sha256').update(readFileSync(file)).digest('hex') !== hash)
      throw new CadError('RESOURCE_CHANGED', '处理期间外部参照发生变化')
  return receipts
}

function scopeResources(drawing: Drawing, file: string, manifest: Manifest) {
  const fonts = new Map<string, string>()
  for (const f of manifest.fonts.filter((f) => f.drawing === file))
    for (const name of f.names) fonts.set(name.toLowerCase(), resourceAlias(file, name))
  const font = (value: string) => fonts.get(String(value).toLowerCase()) || value
  const inline = (value: string) =>
    value.replace(/(\\[fF])([^;|]+)/g, (_all, control, name) => control + font(name))
  for (const style of drawing.db.tables.textStyleTable.newIterator()) {
    style.fileName = font(style.fileName)
    if (style.bigFontFileName) style.bigFontFileName = font(style.bigFontFileName)
  }
  for (const block of drawing.db.tables.blockTable.newIterator())
    for (const e of block.newIterator())
      if (e.dxfTypeName === 'MTEXT') e.contents = inline(e.contents)
  for (const record of drawing.textFields.values())
    if (record.embeddedMText) record.embeddedMText.text = inline(record.embeddedMText.text)
  const names = new Map(
    manifest.images
      .filter((e) => e.drawing === file)
      .map((e) => [e.sourceName, resourceAlias(file, e.sourceName)]),
  )
  for (const def of drawing.db.objects.imageDefinition.newIterator())
    if (names.has(def.sourceFileName)) def.sourceFileName = names.get(def.sourceFileName)
}

/** Relocate parsed objects before text adapters close over handles and owners.
 * Definition names and all rendering references are remapped as one operation. */
function importDrawing(host: Drawing, child: Drawing, target: any, preserveOverrides: boolean) {
  // Archives keep original handles scoped by the original drawing SHA-256.
  host.constraintGroups.push(...child.constraintGroups)
  host.applicationObjects.push(...child.applicationObjects)
  const db = host.db,
    source = child.db
  const prefix = target.name + '|'
  // New private names avoid cached or unrelated host STYLE/BLOCK collisions.
  let privatePrefix = '__xdxref_' + target.objectId + '|'
  while (
    [
      ...db.tables.blockTable.newIterator(),
      ...db.tables.textStyleTable.newIterator(),
      ...db.tables.linetypeTable.newIterator(),
    ].some((e: any) => String(e.name).startsWith(privatePrefix))
  )
    privatePrefix = '_' + privatePrefix
  const blocks: any[] = [...source.tables.blockTable.newIterator()].filter(
    (b: any) => !b.name.toLowerCase().startsWith('*paper_space'),
  )
  const groups: [string, any[]][] = [
    ['dimStyleTable', [...source.tables.dimStyleTable.newIterator()]],
    ['textStyleTable', [...source.tables.textStyleTable.newIterator()]],
    ['linetypeTable', [...source.tables.linetypeTable.newIterator()]],
    ['layerTable', [...source.tables.layerTable.newIterator()]],
  ]
  const names = new Map<string, Map<string, string>>()
  for (const [table, records] of groups)
    names.set(
      table,
      new Map(
        records.map((e: any) => [
          String(e.name).toLowerCase(),
          table === 'layerTable'
            ? e.name === '0'
              ? '0'
              : prefix + e.name
            : table === 'linetypeTable' && ['bylayer', 'byblock'].includes(e.name.toLowerCase())
              ? e.name
              : privatePrefix + e.name,
        ]),
      ),
    )
  names.set(
    'blockTable',
    new Map(
      blocks.map((b) => [
        b.name.toLowerCase(),
        b === source.tables.blockTable.modelSpace ? target.name : privatePrefix + b.name,
      ]),
    ),
  )
  const lookup = (table: string, name: string) =>
    names.get(table)?.get(String(name).toLowerCase()) ?? name
  const handles = new Map<string, string>()
  const id = (old: unknown) => {
    if (!old || old === '0') return old as string
    const k = key(old)
    if (!handles.has(k)) handles.set(k, db.generateUniqueHandle())
    return handles.get(k)!
  }
  handles.set(key(source.tables.blockTable.modelSpace.objectId), target.objectId)
  const blockEntities = new Map(blocks.map((b) => [b, [...b.newIterator()] as any[]]))
  const records = [...blockEntities.values()].flat()
  const attrs = records.flatMap((e) =>
    typeof e.attributeIterator === 'function' ? [...e.attributeIterator()] : [],
  )
  const imageDefs: any[] = [...source.objects.imageDefinition.newIterator()]
  for (const e of [
    ...groups.flatMap(([, records]) => records),
    ...blocks,
    ...records,
    ...attrs,
    ...imageDefs,
  ])
    id(e.objectId)
  const move = (e: any) => {
    const newId = id(e.objectId)
    source.releaseObjectHandle(e)
    e.objectId = newId
    e.database = db
  }
  for (const [table, items] of groups)
    for (const item of items) {
      const name = lookup(table, item.name)
      if (
        (table === 'layerTable' &&
          (name === '0' || (preserveOverrides && host.xrefSettings.visretain === 1))) ||
        (table === 'linetypeTable' && ['bylayer', 'byblock'].includes(name.toLowerCase()))
      ) {
        const existing = db.tables[table].getAt(name)
        if (existing) {
          handles.set(key(item.objectId), existing.objectId)
          continue
        }
      }
      item.name = name
      if (table === 'layerTable') item.linetype = lookup('linetypeTable', item.linetype)
      if (table === 'linetypeTable') {
        const pattern = item.getAttrWithoutException('pattern')
        if (pattern)
          item.setAttr(
            'pattern',
            pattern.map((p: any) => ({
              ...p,
              ...(p.styleObjectId ? { styleObjectId: id(p.styleObjectId) } : {}),
              ...(p.style ? { style: lookup('textStyleTable', p.style) } : {}),
            })),
          )
      }
      move(item)
      db.tables[table].add(item)
    }
  const destination = new Map<any, any>()
  for (const b of blocks) {
    if (b === source.tables.blockTable.modelSpace) {
      destination.set(b, target)
      continue
    }
    // Keep parsed block properties; entities are appended only after all names exist.
    const block = new AcDbBlockTableRecord({
      name: lookup('blockTable', b.name),
      flags: b.flags,
      origin: b.origin.clone(),
      blockInsertUnits: b.blockInsertUnits,
    })
    block.objectId = id(b.objectId)
    db.tables.blockTable.add(block)
    destination.set(b, block)
  }
  const base = child.xrefSettings.base
  if (!base || ![base.x, base.y, base.z].every(Number.isFinite))
    throw new CadError('XREF_BASE', '无法读取外部参照的模型插入基点')
  target.origin = new AcGePoint3d(base.x, base.y, base.z)
  for (const def of imageDefs) {
    move(def)
    db.objects.imageDefinition.setAt(privatePrefix + def.objectId, def)
  }
  for (const e of [...records, ...attrs]) {
    const old = key(e.objectId)
    e.layer = lookup('layerTable', e.layer)
    if (e.lineType) e.lineType = lookup('linetypeTable', e.lineType)
    const declared = child.textStyleNames.get(old) || e.styleName
    if (declared) e.styleName = lookup('textStyleTable', declared)
    if (e.dxfTypeName === 'LEADER') {
      e.dimensionStyle = lookup('dimStyleTable', e.dimensionStyle)
      if (e.associatedAnnotation) e.associatedAnnotation = id(e.associatedAnnotation)
      const tags = e.getXData('ACAD')
      if (tags) {
        for (const tag of tags) if (tag.code === 1005) tag.value = id(tag.value)
        e.setXData('ACAD', tags)
      }
    }
    if (e.dxfTypeName === 'INSERT') e.blockName = lookup('blockTable', e.blockName)
    if (e.dxfTypeName === 'DIMENSION' && e.dimBlockId)
      e.dimBlockId = lookup('blockTable', e.dimBlockId)
    if (e.dxfTypeName === 'IMAGE') e.imageDefId = id(e.imageDefId)
    move(e)
  }
  for (const [b, items] of blockEntities) destination.get(b).appendEntity(items)
  const merge = (to: Map<string, any>, from: Map<string, any>, adapt = (v: any) => v) => {
    for (const [handle, value] of from) to.set(key(id(handle)), adapt(structuredClone(value)))
  }
  merge(host.textFields, child.textFields, (v) => {
    if (v.embeddedMText?.styleName)
      v.embeddedMText.styleName = lookup('textStyleTable', v.embeddedMText.styleName)
    return v
  })
  merge(host.mtext, child.mtext, (v) => {
    for (const tag of v.legacyColumns?.tags || []) if (tag.code === 1005) tag.value = id(tag.value)
    return v
  })
  merge(host.images, child.images)
  merge(host.blockClips, child.blockClips)
  merge(host.blockMetadata, child.blockMetadata)
  for (const handle of child.extendedInserts) host.extendedInserts.add(key(id(handle)))
  merge(host.textVerticalAlignments, child.textVerticalAlignments)
  merge(host.textStyleNames, child.textStyleNames, (v) => lookup('textStyleTable', v))
  host.expected.push(
    ...child.expected.map((e) => ({
      ...e,
      handle: id(e.handle),
      owner: id(e.owner),
      layer: lookup('layerTable', e.layer),
    })),
  )
  host.dwgTextWarnings.push(
    ...child.dwgTextWarnings.map((w: any) => ({
      ...w,
      detail: { ...w.detail, handle: id(w.detail.handle) },
    })),
  )
  if (child.dwgStats?.unknownEntityCount)
    throw new CadError('UNKNOWN_DWG_ENTITIES', '外部参照存在解码器未读取实体', child.dwgStats)
}
