/** Verified application records are retained as data. Unknown dictionaries,
 * dynamic-block programs and display/filter records are never inferred passive. */
export type BlockMetadata = {
  dictionary: string
  records: {
    type?: string
    name: string
    handle: string
    cloning?: number
    data: { code: number; value: unknown }[]
  }[]
  sourceSha256?: string
  filter?: string
  savedRepresentation?: { block: string; programDictionary: string; evaluated: false }
}
type Entry = {
  type: string
  handle: string
  owner?: string
  entries?: [string, string][]
  extension?: boolean
  cloning?: number
  data?: { code: number; value: unknown }[]
}
type DxfRecord = { type: string; pairs: { code: number; value: string }[] }
const key = (value: unknown) => String(value ?? '').toUpperCase()
const metadataNames = new Set([
  'FrameData',
  'FrameSize',
  'VolumnFirstPage',
  'VolumnSecondPage',
  'VolumnPageNum',
  'CPEntityInfo',
  'CPWireInfo',
  'CPWireMainEqu',
  'CPCableInfo',
  'OtherEquEnitity',
  'CPCubicleInfo',
  'CableID',
  'TerRowID',
  'To',
  'CoreIDs',
  'JoinPt',
  'Ground',
  'CPODFTable',
  'CPODFTableCPCubicle',
  'CPODFTableLightFibre',
])
function classify(inserts: Map<string, string>, objects: Entry[]) {
  const byId = new Map<string, Entry>()
  for (const entry of objects) {
    const id = key(entry.handle)
    byId.set(id, byId.has(id) ? { type: 'DUPLICATE', handle: id } : entry)
  }
  const metadata = new Map<string, BlockMetadata>(),
    filters = new Map<string, string>()
  for (const [handle, dictionary] of inserts) {
    const root = byId.get(key(dictionary))
    if (
      !root ||
      root.type !== 'DICTIONARY' ||
      key(root.owner) !== key(handle) ||
      root.extension ||
      !root.entries?.length ||
      root.entries.length > 128
    )
      continue
    const names = new Set<string>(),
      refs = new Set<string>()
    const records: BlockMetadata['records'] = []
    let filter: string | undefined,
      valid = true
    for (const [name, ref] of root.entries) {
      const id = key(ref),
        record = byId.get(id)
      if (!id || names.has(name) || refs.has(id)) {
        valid = false
        break
      }
      names.add(name)
      refs.add(id)
      if (name === 'ACAD_FILTER') {
        filter = id
        continue
      }
      if (
        (!metadataNames.has(name) && record?.type !== 'VLO-VL') ||
        !record ||
        !['XRECORD', 'VLO-VL'].includes(record.type) ||
        key(record.owner) !== key(dictionary) ||
        record.extension ||
        !Array.isArray(record.data) ||
        record.data.length > 100000 ||
        record.data.some(
          (p, i) =>
            !Number.isInteger(p.code) ||
            p.code < 0 ||
            p.code > 369 ||
            (p.code === 0 && (i !== 0 || p.value !== name)) ||
            (typeof p.value === 'number' && !Number.isFinite(p.value)),
        ) ||
        JSON.stringify(record.data).length > 1024 * 1024
      ) {
        valid = false
        break
      }
      records.push({
        name,
        handle: id,
        type: record.type,
        cloning: record.cloning,
        data: record.data,
      })
    }
    if (!valid) continue
    if (filter) filters.set(key(handle), filter)
    // A filter must still be validated independently, even with known siblings.
    // Only wholly passive dictionaries can authorize an INSERT without a clip.
    if (records.length) metadata.set(key(handle), { dictionary: key(dictionary), records, filter })
  }
  return { metadata, filters }
}
export function dwgBlockMetadata(
  model: any,
  inserts: Map<string, string>,
  extendedObjects: Set<string>,
  applicationObjects: any[] = [],
  useSavedRepresentation = false,
) {
  const objects: Entry[] = [
    ...applicationObjects
      .filter((r) => r.type === 'VLO-VL' && r.disposition === 'retained-data')
      .map((r) => ({
        type: 'VLO-VL',
        handle: r.handle,
        owner: r.owner,
        extension: r.extension !== '0',
        data: [
          { code: 90, value: r.signature },
          { code: 91, value: r.length },
          { code: 92, value: r.flags },
          { code: 300, value: r.serializedValue },
        ],
      })),
    ...model.objects.DICTIONARY.map((d: any) => ({
      type: 'DICTIONARY',
      handle: d.handle,
      owner: d.ownerHandle,
      entries: Object.entries(d.entries) as [string, string][],
      extension: extendedObjects.has(key(d.handle)),
    })),
    ...(model.objects.XRECORD || []).map((r: any) => ({
      type: 'XRECORD',
      handle: r.handle,
      owner: r.ownerHandle,
      extension: extendedObjects.has(key(r.handle)),
      cloning: r.cloning,
      data: r.data,
    })),
  ]
  const result = classify(inserts, objects)
  if (useSavedRepresentation) {
    const dicts = new Map(
      objects.filter((o) => o.type === 'DICTIONARY').map((o) => [key(o.handle), o]),
    )
    const entities = [
      ...model.entities,
      ...model.tables.BLOCK_RECORD.entries.flatMap((b: any) => b.entities),
    ]
    for (const [handle, dictionary] of inserts) {
      if (result.metadata.has(handle)) continue
      const d = dicts.get(key(dictionary)),
        entry = d?.entries?.[0]
      const representation = entry && dicts.get(key(entry[1]))
      const e = entities.find((e: any) => key(e.handle) === key(handle))
      const block = model.tables.BLOCK_RECORD.entries.find((b: any) => b.name === e?.name)
      // A saved anonymous evaluated block is printable without running its
      // editing program. No sibling filter/display program may be bypassed.
      if (
        d?.entries?.length !== 1 ||
        entry?.[0] !== 'AcDbBlockRepresentation' ||
        d.extension ||
        key(d.owner) !== key(handle) ||
        representation?.extension ||
        key(representation?.owner) !== key(dictionary) ||
        !representation?.entries?.some(([name]) => name === 'AcDbRepData') ||
        !/^\*U\d+$/i.test(e?.name || '') ||
        !block?.entities?.length
      )
        continue
      result.metadata.set(key(handle), {
        dictionary: key(dictionary),
        records: [],
        savedRepresentation: { block: e.name, programDictionary: key(entry[1]), evaluated: false },
      })
    }
  }
  return result
}
export function dxfBlockMetadata(records: DxfRecord[]) {
  const value = (r: DxfRecord, code: number) => {
    let depth = 0
    for (const p of r.pairs) {
      if (p.code === 102 && p.value.startsWith('{')) {
        depth++
        continue
      }
      if (p.code === 102 && p.value === '}') {
        depth--
        continue
      }
      if (!depth && p.code === code) return p.value
    }
    return undefined
  }
  const extension = (r: DxfRecord) => {
    const index = r.pairs.findIndex((p) => p.code === 102 && p.value === '{ACAD_XDICTIONARY')
    return index < 0
      ? undefined
      : r.pairs[index + 1]?.code === 360
        ? key(r.pairs[index + 1]!.value)
        : 'INVALID'
  }
  const inserts = new Map(
    records
      .filter((r) => r.type === 'INSERT' && extension(r))
      .map((r) => [key(value(r, 5)), extension(r)!]),
  )
  const objects: Entry[] = records
    .filter((r) => ['DICTIONARY', 'XRECORD'].includes(r.type))
    .map((r) => {
      const start = r.pairs.findIndex((p) => p.code === 100 && p.value === 'AcDbXrecord')
      const data = start < 0 ? undefined : r.pairs.slice(start + 1)
      const cloning = data?.[0]?.code === 280 ? Number(data.shift()!.value) : undefined
      return {
        type: r.type,
        handle: key(value(r, 5)),
        owner: value(r, 330),
        extension: !!extension(r),
        cloning,
        entries:
          r.type === 'DICTIONARY'
            ? r.pairs.flatMap((p, i) =>
                p.code === 3
                  ? [
                      [
                        p.value,
                        [350, 360].includes(r.pairs[i + 1]?.code ?? -1)
                          ? r.pairs[i + 1]!.value
                          : 'INVALID',
                      ] as [string, string],
                    ]
                  : [],
              )
            : undefined,
        data: data?.map(({ code, value }) => ({ code, value })),
      }
    })
  return { ...classify(inserts, objects), inserts }
}
