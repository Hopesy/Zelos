import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { CadError } from './contracts.ts'

/** Native errors are a bitmask, not a single opaque numeric status. */
export function dwgErrorFlags(code: number) {
  return [
    'WRONGCRC',
    'NOTYETSUPPORTED',
    'UNHANDLEDCLASS',
    'INVALIDTYPE',
    'INVALIDHANDLE',
    'INVALIDEED',
    'VALUEOUTOFBOUNDS',
    'CLASSESNOTFOUND',
    'SECTIONNOTFOUND',
    'PAGENOTFOUND',
    'INTERNALERROR',
    'INVALIDDWG',
    'IOERROR',
    'OUTOFMEM',
  ].filter((_, bit) => code & (1 << bit))
}

/** Keep the upstream JS model/converter API; replace only the pinned C/WASM
 * decoder with our reproducible, verified patches. No installed CAD is involved. */
export async function createDwgDecoder() {
  const { LibreDwg }: any = await import('@mlightcad/libredwg-web')
  const root = new URL('../vendor/libredwg/', import.meta.url)
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', root), 'utf8'))
  for (const name of ['libredwg-web.js', 'libredwg-web.wasm']) {
    const hash = createHash('sha256')
      .update(readFileSync(new URL(name, root)))
      .digest('hex')
    if (hash !== manifest.files[name])
      throw new CadError('DWG_DECODER_INTEGRITY', 'DWG 解码模块与固定版本清单不一致', { name })
  }
  const { default: factory } = await import(new URL('libredwg-web.js', root).href)
  const module = await factory({ wasmBinary: readFileSync(new URL('libredwg-web.wasm', root)) })
  return { lib: LibreDwg.createByWasmInstance(module), manifest, module }
}

/** dwg_read_data discards the native status. Read it explicitly: partially
 * decoded data must never be certified as a successful input. Caller frees it. */
export function readDwgBytes(lib: any, bytes: ArrayBuffer, module?: any, recover = false) {
  const name = 'xdtrace-input.dwg'
  try {
    lib.FS.writeFile(name, new Uint8Array(bytes))
    return (
      module?.xdtrace_read_file ? module.xdtrace_read_file(name, recover) : lib.dwg_read_file(name)
    ) as {
      data: number
      error: number
      originalError?: number
      issues?: any[]
    }
  } finally {
    if (lib.FS.analyzePath(name).exists) lib.FS.unlink(name)
  }
}

/** Pinned JS converter already has INSERT array fields but never dispatches
 * TYPE_MINSERT. Reuse that path without ever casting the different native
 * MINSERT struct to INSERT (their attribute pointers have different offsets). */
export function convertDwgWithArrays(lib: any, pointer: number, quarantined: any[] = []) {
  // Leave the native database intact for diagnostics/freeing. Exclude only
  // the specific failed records from the JS converter, including every block.
  if (quarantined.length) {
    const original = Object.getOwnPropertyDescriptor(lib, 'dwg_object_get_fixedtype')
    const getType = lib.dwg_object_get_fixedtype.bind(lib)
    const excluded = new Map(
      quarantined.map((r) => [lib.dwg_get_object(pointer, r.index), r.entity ? 65534 : 65535]),
    )
    lib.dwg_object_get_fixedtype = (o: number) => excluded.get(o) ?? getType(o)
    try {
      return convertDwgWithArrays(lib, pointer)
    } finally {
      if (original) Object.defineProperty(lib, 'dwg_object_get_fixedtype', original)
      else delete lib.dwg_object_get_fixedtype
    }
  }
  const fixedType = lib.dwg_object_get_fixedtype.bind(lib)
  const attributes = lib.dwg_entity_insert_get_attribs.bind(lib)
  const arrays = new Map<number, number>()
  const objects: number[] = []
  for (let i = 0; i < lib.dwg_get_num_objects(pointer); i++) {
    const object = lib.dwg_get_object(pointer, i)
    objects.push(object)
    if (object && fixedType(object) === 8) {
      const tio = lib.dwg_object_to_entity_tio(object)
      for (const field of ['num_cols', 'num_rows']) {
        const count = lib.dwg_dynapi_entity_data(tio, field)
        if (!Number.isInteger(count) || count < 1)
          throw new CadError('BLOCK_ARRAY', 'DWG 阵列行列数无效')
      }
      arrays.set(tio, object)
    }
  }
  if (!arrays.size) return lib.convertEx(pointer)
  const indices = new Map(objects.map((object, i) => [object, i]))
  const originalType = Object.getOwnPropertyDescriptor(lib, 'dwg_object_get_fixedtype')
  const originalAttributes = Object.getOwnPropertyDescriptor(lib, 'dwg_entity_insert_get_attribs')
  lib.dwg_object_get_fixedtype = (object: number) => {
    const type = fixedType(object)
    return type === 8 ? 7 : type
  }
  lib.dwg_entity_insert_get_attribs = (tio: number) => {
    if (!arrays.has(tio)) return attributes(tio)
    const field = (name: string) => lib.dwg_dynapi_entity_data(tio, name)
    if (!field('has_attribs')) return []
    const count = field('num_owned'),
      vector = field('attribs')
    let result: number[]
    if (count > 0 && vector) {
      if (!Number.isInteger(count) || count > 100000)
        throw new CadError('DWG_ARRAY_ATTRIBUTES', '阵列属性数量无效')
      result = lib
        .dwg_ptr_to_object_ref_ptr_array(vector, count)
        .map((ref: any) => lib.dwg_ref_get_object(ref))
    } else {
      const first = lib.dwg_ref_get_object(field('first_attrib'))
      const last = lib.dwg_ref_get_object(field('last_attrib'))
      const start = indices.get(first),
        end = indices.get(last)
      if (start === undefined || end === undefined || end < start || end - start > 100000)
        throw new CadError('DWG_ARRAY_ATTRIBUTES', '阵列属性链缺失或无效')
      result = objects.slice(start, end + 1).filter((object) => fixedType(object) === 2)
    }
    if (
      !result.length ||
      result.some((object) => !object || fixedType(object) !== 2) ||
      new Set(result).size !== result.length
    )
      throw new CadError('DWG_ARRAY_ATTRIBUTES', '阵列属性引用缺失、重复或类型无效')
    const owner = lib.dwg_object_entity_get_handle_object(
      lib.dwg_object_to_entity(arrays.get(tio)),
    ).value
    if (
      result.some(
        (object) =>
          lib.dwg_object_entity_get_ownerhandle_object(lib.dwg_object_to_entity(object))
            .absolute_ref !== owner,
      )
    )
      throw new CadError('DWG_ARRAY_ATTRIBUTES', '阵列属性的归属关系冲突')
    return result
  }
  try {
    return lib.convertEx(pointer)
  } finally {
    for (const [name, descriptor] of [
      ['dwg_object_get_fixedtype', originalType],
      ['dwg_entity_insert_get_attribs', originalAttributes],
    ] as const) {
      if (descriptor) Object.defineProperty(lib, name, descriptor)
      else delete lib[name]
    }
  }
}

/** The pinned JS converter exposes DWG lineweight enum indices, whereas the
 * data model expects DXF hundredths of a millimetre (and negative sentinels). */
export function normalizeDwgLineweights(model: any) {
  const widths = [
    0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200,
    211,
  ]
  const seen = new Set<object>()
  function normalize(record: any) {
    if (seen.has(record)) return
    seen.add(record)
    const value = record.lineweight
    if (value != null) {
      const weight =
        widths[value] ?? ({ 28: 0, 29: -1, 30: -2, 31: -3 } as Record<number, number>)[value]
      if (!Number.isInteger(value) || weight === undefined)
        throw new CadError('DWG_LINEWEIGHT', 'DWG 线宽编号无效', { handle: record.handle, value })
      record.lineweight = weight
    }
    for (const attribute of record.attribs || []) normalize(attribute)
  }
  for (const layer of model.tables.LAYER.entries) normalize(layer)
  for (const entity of model.entities) normalize(entity)
  for (const block of model.tables.BLOCK_RECORD.entries)
    for (const entity of block.entities) normalize(entity)
}
