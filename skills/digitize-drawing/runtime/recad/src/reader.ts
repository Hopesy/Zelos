import { readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { CadError } from './contracts.ts'
import { captureDwgBlockClips, type BlockClip } from './block-clip.ts'
import { dwgBlockMetadata, type BlockMetadata } from './block-metadata.ts'
import { captureConstraintGroups } from './constraints.ts'
import { captureApplicationObjects, validateApplicationOwnership } from './application-objects.ts'
import { captureDwgLeaders } from './leader.ts'
import { alignDwgDictionaries } from './dwg-dictionaries.ts'
import { inspectDxf } from './dxf.ts'
import { installReaderAdapters } from './reader-adapters.ts'
import {
  createDwgDecoder,
  readDwgBytes,
  dwgErrorFlags,
  normalizeDwgLineweights,
  convertDwgWithArrays,
} from './dwg.ts'
import { captureDwgLineTypes } from './line-type.ts'
import { captureDwgImages, type RasterSource } from './raster-image.ts'
import { captureDwgText, type TextImportFields, type MTextImportFields } from './text/imports.ts'
const require = createRequire(import.meta.url)
const {
  AcDbDatabase,
  AcDbDatabaseConverterManager,
  AcDbFileType,
} = require('@mlightcad/data-model')
const { AcDbLibreDwgConverter } = require('@mlightcad/libredwg-converter')
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

/** Read with the same independent decoder for root drawings and bundled dependencies.
 * Keep omitted source fields until all references have been rebound. */
export async function readDrawing(source: string, recover = false) {
  const inputStat = statSync(source)
  if (!inputStat.isFile() || !inputStat.size || inputStat.size > 60 * 1024 * 1024)
    throw new CadError('INPUT_SIZE', 'CAD 输入必须是 1 字节至 60 MiB 的普通文件')
  const original = readFileSync(source)
  if (!original.length || original.length > 60 * 1024 * 1024)
    throw new CadError('INPUT_SIZE', 'CAD 文件必须为 1 字节至 60 MiB')
  const sourceSha256 = sha256(original)
  const extension = path.extname(source).toLowerCase()
  if (!['.dwg', '.dxf'].includes(extension)) throw new CadError('INPUT_FORMAT', '只接受 DWG/DXF')
  const isDwg = extension === '.dwg'
  if (isDwg && !/^AC10\d{2}$/.test(original.subarray(0, 6).toString('ascii')))
    throw new CadError('INPUT_FORMAT', 'DWG 文件头无效')
  const dxf = isDwg ? undefined : inspectDxf(original)
  const bytes = dxf?.bytes || original
  let dwgStats: any
  let decodeIssues: any[] = []
  let constraintGroups: ReturnType<typeof captureConstraintGroups> = []
  let applicationObjects: ReturnType<typeof captureApplicationObjects> = []
  let xrefSettings = dxf?.xrefSettings
  const extendedInserts = dxf?.extendedInserts ?? new Set<string>()
  let blockClips = dxf?.blockClips ?? new Map<string, BlockClip>()
  let blockMetadata = dxf?.blockMetadata ?? new Map<string, BlockMetadata>()
  const dwgXrefPaths = new Map<string, string>()
  let dwgTextFields = new Map<string, TextImportFields>()
  let dwgMText = new Map<string, MTextImportFields>()
  let dwgImages = new Map<string, RasterSource>()
  let dwgTextRecoveries: unknown[] = []
  let dwgTextWarnings: { code: string; detail: unknown }[] = []
  let dwgFailure: CadError | undefined
  let dwgDecoder:
    { revision: string; wasmSha256: string; readError: number; remainingError: number } | undefined
  if (isDwg) {
    // Validate/load before db.read, whose converter wrapper can swallow errors.
    const { lib, manifest, module } = await createDwgDecoder()
    class NodeDwgConverter extends AcDbLibreDwgConverter {
      processObjects(model: any, db: any) {
        alignDwgDictionaries(model, db)
        return super.processObjects(model, db)
      }
      async parse(buffer: ArrayBuffer) {
        const read = readDwgBytes(lib, buffer, module, recover)
        decodeIssues = read.issues || []
        const pointer = read.data
        dwgDecoder = {
          revision: manifest.revision,
          wasmSha256: manifest.files['libredwg-web.wasm'],
          readError: read.originalError ?? read.error,
          remainingError: read.error,
        }
        try {
          if (!pointer || read.error !== 0) {
            const flags = dwgErrorFlags(read.error)
            dwgFailure = new CadError(
              'DWG_DECODE',
              'DWG 未完整解码' + (flags.length ? '：' + flags.join(', ') : ''),
              { code: read.error, flags, objects: decodeIssues },
            )
            throw dwgFailure
          }
          constraintGroups = captureConstraintGroups(module, pointer, sourceSha256)
          applicationObjects = captureApplicationObjects(module, pointer, sourceSha256)
          const result = convertDwgWithArrays(
            lib,
            pointer,
            decodeIssues.filter((r) => r.quarantined),
          )
          validateApplicationOwnership(applicationObjects, result.database)
          captureDwgLeaders(result.database, lib, pointer)
          const header = result.database.header
          const dictionaries = result.database.objects.DICTIONARY
          const nod = dictionaries.find((d: any) => !d.ownerHandle || d.ownerHandle === '0')
          const variableId = nod?.entries?.AcDbVariableDictionary
          const variables = dictionaries.find((d: any) => d.handle === variableId)
          const variable = (name: string, fallback = 0) => {
            const refs = [variables].filter(Boolean).flatMap((d: any) =>
              Object.entries(d.entries)
                .filter(([k]) => k.toUpperCase() === name)
                .map(([, v]) => v),
            )
            if (refs.length > 1)
              throw new CadError('XREF_LAYER_POLICY', '外部参照系统变量重复：' + name)
            if (!refs.length) return fallback
            const object = lib.dwg_resolve_handle(pointer, BigInt('0x' + refs[0]))
            const value = lib.dwg_dynapi_entity_data(
              lib.dwg_object_to_object_tio(object),
              'strvalue',
            )
            if (typeof value !== 'string' || !/^\d+$/.test(value))
              throw new CadError('XREF_LAYER_POLICY', '无法读取外部参照系统变量：' + name)
            return Number(value)
          }
          xrefSettings = {
            visretain: Number(header.VISRETAIN ?? 1),
            visretainmode: variable('VISRETAINMODE'),
            override: variable('XREFOVERRIDE'),
            clipFrame: variable('XCLIPFRAME', Number(header.XCLIPFRAME ?? 2)),
            base: lib.dwg_dynapi_header_data(pointer, 'INSBASE') as any,
          }
          for (const b of result.database.tables.BLOCK_RECORD.entries) {
            if (!(b.flags & 12)) continue
            const object = lib.dwg_resolve_handle(pointer, BigInt('0x' + b.handle))
            const value = lib.dwg_dynapi_entity_data(
              lib.dwg_object_to_object_tio(object),
              'xref_pname',
            )
            if (typeof value !== 'string')
              throw new CadError('XREF_PATH', 'DWG 外部参照路径未读取：' + b.name)
            dwgXrefPaths.set(String(b.handle).toUpperCase(), value)
          }
          const extensions = new Map<string, string>()
          const extendedFilters = new Set<string>()
          for (let i = 0; i < lib.dwg_get_num_objects(pointer); i++) {
            const object = lib.dwg_get_object(pointer, i)
            if (![7, 8].includes(lib.dwg_object_get_fixedtype(object))) continue
            const entity = lib.dwg_object_to_entity(object)
            const ref = lib.dwg_object_entity_get_xdicobjhandle_object(entity)
            if (ref?.absolute_ref) {
              const handle = lib
                .dwg_object_entity_get_handle_object(entity)
                .value.toString(16)
                .toUpperCase()
              extendedInserts.add(handle)
              extensions.set(handle, ref.absolute_ref.toString(16).toUpperCase())
            }
          }
          // The pinned object's handle accessor returns zero for these native
          // objects. Use the converted, resolved handle to retain filter identity.
          for (const filter of [
            ...result.database.objects.SPATIAL_FILTER,
            ...result.database.objects.DICTIONARY,
            ...(result.database.objects.XRECORD || []),
          ]) {
            const object = lib.dwg_resolve_handle(pointer, BigInt('0x' + filter.handle))
            const ref = lib.dwg_object_object_get_xdicobjhandle_object(
              lib.dwg_object_to_object(object),
            )
            if (ref?.absolute_ref) extendedFilters.add(String(filter.handle).toUpperCase())
          }
          const classified = dwgBlockMetadata(
            result.database,
            extensions,
            extendedFilters,
            applicationObjects,
            recover,
          )
          blockMetadata = classified.metadata
          blockClips = captureDwgBlockClips(
            result.database,
            extensions,
            extendedFilters,
            classified.filters,
          )
          normalizeDwgLineweights(result.database)
          captureDwgLineTypes(result.database, lib, pointer)
          dwgImages = captureDwgImages(result.database, lib, pointer)
          dwgStats = result.stats
          const text = captureDwgText(result.database, lib, pointer)
          dwgTextFields = text.fields
          dwgMText = text.mtext
          dwgTextRecoveries = text.recovered
          dwgTextWarnings = text.warnings
          return { model: result.database, data: result.stats }
        } catch (error) {
          if (error instanceof CadError) dwgFailure = error
          throw error
        } finally {
          if (pointer) lib.dwg_free(pointer)
        }
      }
    }
    AcDbDatabaseConverterManager.instance.register(AcDbFileType.DWG, new NodeDwgConverter())
  }
  const db = new AcDbDatabase()
  installReaderAdapters()
  try {
    await db.read(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      { readOnly: true, fileName: path.basename(source), circleSides: 1000 },
      isDwg ? AcDbFileType.DWG : AcDbFileType.DXF,
    )
  } catch (error) {
    throw dwgFailure ?? error
  }
  if (dwgFailure) throw dwgFailure
  if (db.lastOpenError) throw new CadError('CAD_READ', String(db.lastOpenError))
  for (const b of db.tables.blockTable.newIterator())
    if (dwgXrefPaths.has(String(b.objectId).toUpperCase()))
      b.pathName = dwgXrefPaths.get(String(b.objectId).toUpperCase())
  if (!isDwg)
    for (const line of db.tables.linetypeTable.newIterator()) {
      const pattern = line.getAttrWithoutException('pattern')
      if (pattern)
        line.setAttr(
          'pattern',
          pattern.map((part: any) => ({
            ...part,
            rotation: ((part.rotation || 0) * Math.PI) / 180,
          })),
        )
    }
  for (const item of blockMetadata.values()) item.sourceSha256 = sourceSha256
  return {
    db,
    sourcePath: realpathSync(source),
    sourceSha256,
    isDwg,
    dxf,
    dwgStats,
    decodeIssues,
    constraintGroups,
    applicationObjects,
    dwgDecoder,
    dwgTextRecoveries,
    dwgTextWarnings,
    xrefSettings: xrefSettings!,
    extendedInserts,
    blockClips,
    blockMetadata,
    textFields: dxf?.textFields ?? dwgTextFields,
    mtext: dxf?.mtext ?? dwgMText,
    images: dxf?.images ?? dwgImages,
    textStyleNames: dxf?.textStyleNames ?? new Map<string, string>(),
    textVerticalAlignments: dxf?.textVerticalAlignments ?? new Map<string, number>(),
    expected: dxf?.expected ?? [],
  }
}
export type Drawing = Awaited<ReturnType<typeof readDrawing>>
