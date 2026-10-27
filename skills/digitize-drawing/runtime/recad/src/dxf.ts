import { CadError } from './contracts.ts'
import { captureDxfBlockClips } from './block-clip.ts'
import { dxfBlockMetadata } from './block-metadata.ts'
import type { TextImportFields, MTextImportFields } from './text/imports.ts'
import type { RasterSource } from './raster-image.ts'
import { binaryDxfSentinel, binaryDxfToText } from './binary-dxf.ts'
import type { LegacyColumns } from './legacy-columns.ts'

type Pair = { code: number; value: string; line: number }
type Record = { type: string; pairs: Pair[]; section: string }
const structural = new Set(['BLOCK', 'ENDBLK', 'SEQEND', 'VERTEX'])

/** Validate the DXF envelope and retain source fields omitted by the upstream
 * reader. Changes are confined to its in-memory adapter copy. */
export function inspectDxf(bytes: Buffer) {
  const binary = bytes.subarray(0, 22).equals(binaryDxfSentinel)
  const binaryLegacy = binary && bytes[22] === 0 && bytes[23] !== 0
  if (binary) bytes = binaryDxfToText(bytes)
  const bom = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? 3 : 0
  const text = bytes.subarray(bom).toString('latin1')
  const segments = text.split(/(\r?\n)/)
  const lines = segments.filter((_line, index) => index % 2 === 0)
  while (lines.length && lines.at(-1)!.trim() === '') lines.pop()
  if (lines.length % 2 !== 0) throw new CadError('INVALID_DXF', 'DXF 组码和值没有成对出现')
  const records: Record[] = []
  let current: Record | undefined
  let section = ''
  for (let i = 0; i < lines.length; i += 2) {
    const codeText = lines[i]!.trim()
    if (!/^\d+$/.test(codeText)) throw new CadError('INVALID_DXF', 'DXF 组码无效')
    const code = Number(codeText),
      value = lines[i + 1]!.trim()
    if (code === 0) {
      if (value === 'ENDSEC') section = ''
      current = { type: value, pairs: [], section }
      records.push(current)
    }
    if (code === 2 && current?.type === 'SECTION') section = value
    current?.pairs.push({ code, value, line: i + 1 })
  }
  if (!records.some((r) => r.type === 'SECTION') || records.at(-1)?.type !== 'EOF')
    throw new CadError('INVALID_DXF', 'DXF 缺少 SECTION 或 EOF')
  const entities = records.filter((r) => ['ENTITIES', 'BLOCKS'].includes(r.section))
  const header = records.find(
    (r) => r.type === 'SECTION' && r.pairs.some((p) => p.code === 2 && p.value === 'HEADER'),
  )
  const versionIndex = header?.pairs.findIndex((p) => p.code === 9 && p.value === '$ACADVER') ?? -1
  const legacyR12 = versionIndex >= 0 && header!.pairs[versionIndex + 1]?.value === 'AC1009'
  const pairOf = (r: Record, code: number) => {
    let applicationDepth = 0
    for (const pair of r.pairs) {
      if (pair.code === 102 && pair.value.startsWith('{')) {
        applicationDepth++
        continue
      }
      if (pair.code === 102 && pair.value === '}') {
        applicationDepth--
        continue
      }
      // ACAD_REACTORS includes GROUP handles under code 330. They are not the
      // entity's owner; this matters for INSERTs that belong to a real GROUP.
      if (!applicationDepth && pair.code === code) return pair
    }
  }
  const valueOf = (r: Record, code: number) => pairOf(r, code)?.value
  const embeddedText = new Map<string, { [key: string]: any }>()
  const mtextColumns = new Map<string, { [key: string]: unknown }>()
  const legacyColumns = new Map<string, LegacyColumns>()
  const skipped = new Set<number>()
  let arrayAdaptations = 0
  for (const record of entities) {
    if (record.type === 'INSERT') {
      for (const code of [70, 71]) {
        const count = Number(valueOf(record, code) ?? 1)
        if (!Number.isInteger(count) || count < 1)
          throw new CadError('BLOCK_ARRAY', '阵列行列数无效：' + valueOf(record, 5))
      }
      for (const pair of record.pairs)
        if (pair.code === 100 && pair.value === 'AcDbMInsertBlock') {
          // The pinned reader only recognizes the single INSERT subclass.
          // Normalize its private input copy; readback restores MINSERT.
          segments[pair.line * 2] = 'AcDbBlockReference'
          arrayAdaptations++
        }
    }
    if (record.type === 'MTEXT') {
      const start = record.pairs.findIndex((p) => p.code === 101 && p.value === 'Embedded Object')
      if (start >= 0) {
        const embedded = record.pairs.slice(start + 1)
        const number = (code: number, fallback = 0) =>
          Number(embedded.find((p) => p.code === code)?.value ?? fallback)
        mtextColumns.set(valueOf(record, 5)!.toUpperCase(), {
          columnType: number(71),
          columnCount: number(72),
          columnAutoHeight: !!number(73),
          columnFlowReversed: !!number(74),
          columnWidth: number(44),
          columnGutter: number(45),
          columnDefinedHeight: number(41),
          columnTotalWidth: number(42),
          columnTotalHeight: number(43),
          columnHeights: embedded.filter((p) => p.code === 46).map((p) => Number(p.value)),
          frameDirection: { x: number(10, 1), y: number(20), z: number(30) },
        })
        // The generic reader interprets repeated embedded group codes as main
        // MTEXT fields, corrupting rotation, spacing and attachment. Retain the
        // column metadata separately and only parse the actual main fields.
        for (const pair of record.pairs.slice(start))
          for (let offset = -2; offset < 2; offset++) skipped.add(pair.line * 2 + offset)
        record.pairs = record.pairs.slice(0, start)
      } else if (
        record.pairs.some((p) => p.code === 1000 && p.value === 'ACAD_MTEXT_COLUMN_INFO_BEGIN')
      ) {
        let acad = false
        const tags = record.pairs
          .filter((p) => {
            if (p.code === 1001) {
              acad = p.value === 'ACAD'
              return false
            }
            return acad
          })
          .map((p) => ({ code: p.code, value: p.value }))
        legacyColumns.set(valueOf(record, 5)!.toUpperCase(), {
          tags,
          definedHeight: Number(valueOf(record, 46) || 0),
        })
      }
      continue
    }
    if (!['ATTRIB', 'ATTDEF'].includes(record.type)) continue
    const start = record.pairs.findIndex((p) => p.code === 101 && p.value === 'Embedded Object')
    if (start < 0) continue
    const allTags = record.pairs.slice(start + 1)
    const columnStart = allTags.findIndex((p) => p.code === 101 && p.value === 'Embedded Object')
    const tags = columnStart < 0 ? allTags : allTags.slice(0, columnStart)
    const columnTags = columnStart < 0 ? [] : allTags.slice(columnStart + 1)
    if (columnTags.some((p) => p.code === 101))
      throw new CadError('TEXT_COLUMNS_INVALID', '多行属性具有重复嵌入分栏程序')
    const col = (code: number, fallback = 0) =>
      Number(columnTags.find((p) => p.code === code)?.value ?? fallback)
    const value = (code: number, fallback?: any) =>
      tags.find((p) => p.code === code)?.value ?? fallback
    const num = (code: number, fallback = 0) => Number(value(code, fallback))
    const point = (code: number) => ({ x: num(code), y: num(code + 10), z: num(code + 20) })
    const unicode = (s: string) =>
      Buffer.from(s, 'latin1')
        .toString('utf8')
        .replace(/\\U\+([0-9a-f]{4})/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    embeddedText.set(valueOf(record, 5)!.toUpperCase(), {
      text: unicode(
        tags
          .filter((p) => p.code === 3 || p.code === 1)
          .map((p) => p.value)
          .join(''),
      ),
      height: num(40),
      width: num(41),
      position: point(10),
      directionVector:
        value(11) === undefined
          ? { x: Math.cos((num(50) * Math.PI) / 180), y: Math.sin((num(50) * Math.PI) / 180), z: 0 }
          : point(11),
      normal: value(210) === undefined ? { x: 0, y: 0, z: 1 } : point(210),
      attachmentPoint: num(71, 1),
      drawingDirection: num(72, 1),
      lineSpaceStyle: num(73, 1),
      lineSpaceFactor: num(44, 1),
      styleName: unicode(value(7, valueOf(record, 7) || 'Standard')),
      backgroundFill: num(90),
      mask: {
        flags: num(90),
        scale: num(45, 1.5),
        transparency: num(441),
        aci: value(63) === undefined ? undefined : num(63),
        rgb: value(421) === undefined ? undefined : num(421),
      },
      columnType: columnStart < 0 ? num(75) : col(71),
      columns:
        columnStart < 0
          ? undefined
          : {
              columnType: col(71),
              columnCount: col(72),
              columnAutoHeight: !!col(73),
              columnFlowReversed: !!col(74),
              columnWidth: col(44),
              columnGutter: col(45),
              columnDefinedHeight: col(41),
              columnTotalWidth: col(42),
              columnTotalHeight: col(43),
              columnHeights: columnTags.filter((p) => p.code === 46).map((p) => Number(p.value)),
            },
    })
    for (const pair of record.pairs.slice(start))
      for (let offset = -2; offset < 2; offset++) skipped.add(pair.line * 2 + offset)
    record.pairs = record.pairs.slice(0, start)
  }
  const insertHandles = new Set(
    entities.filter((r) => r.type === 'INSERT').map((r) => valueOf(r, 5)),
  )
  const adaptations: { handle: string; from: string; to: string }[] = []
  let insert: Record | undefined
  for (const record of entities) {
    if (record.type === 'INSERT') {
      insert = record
      continue
    }
    if (record.type !== 'ATTRIB') {
      insert = undefined
      continue
    }
    if (!insert) throw new CadError('ATTRIBUTE_OWNER', '发现没有 INSERT 序列的 ATTRIB')
    const handle = valueOf(insert, 5),
      owner = pairOf(record, 330)
    // R12 encodes ownership by INSERT/ATTRIB/SEQEND sequence, not group 330.
    if (legacyR12 && handle && !owner) {
      const ownHandle = pairOf(record, 5)
      if (!ownHandle) throw new CadError('ATTRIBUTE_OWNER', '旧版 ATTRIB 缺少句柄')
      segments[ownHandle.line * 2] += '\n330\n' + handle
      adaptations.push({ handle: ownHandle.value, from: 'R12-sequence', to: handle })
      continue
    }
    if (!handle || !owner) throw new CadError('ATTRIBUTE_OWNER', 'ATTRIB 缺少明确的对象归属')
    if (owner.value !== handle) {
      if (insertHandles.has(owner.value) || owner.value !== valueOf(insert, 330))
        throw new CadError('ATTRIBUTE_OWNER', 'ATTRIB 的序列与归属关系冲突')
      adaptations.push({ handle: valueOf(record, 5) || '', from: owner.value, to: handle })
      segments[owner.line * 2] = handle
    }
  }
  const insertOwners = new Map(
    entities.filter((r) => r.type === 'INSERT').map((r) => [valueOf(r, 5), valueOf(r, 330)]),
  )
  const expected = entities
    .filter((r) => !structural.has(r.type))
    .map((r) => ({
      type: r.type,
      handle: valueOf(r, 5),
      owner:
        r.type === 'ATTRIB'
          ? insertOwners.get(valueOf(r, 330)) || valueOf(r, 330)
          : valueOf(r, 330),
      layer: valueOf(r, 8) || '0',
      visible: valueOf(r, 60) !== '1',
      paperSpace: valueOf(r, 67) === '1',
    }))
  if (expected.some((r) => !r.handle)) throw new CadError('INVALID_DXF', '图元缺少句柄')
  if (new Set(expected.map((r) => r.handle)).size !== expected.length)
    throw new CadError('INVALID_DXF', 'DXF 包含重复图元句柄')
  const blockExtensions = dxfBlockMetadata(records)
  return {
    blockMetadata: blockExtensions.metadata,
    blockClips: captureDxfBlockClips(records, blockExtensions.filters),
    xrefSettings: (() => {
      const nod = records.find(
        (r) => r.type === 'DICTIONARY' && (!valueOf(r, 330) || valueOf(r, 330) === '0'),
      )
      const variableIndex =
        nod?.pairs.findIndex((p) => p.code === 3 && p.value === 'AcDbVariableDictionary') ?? -1
      const variableId = variableIndex < 0 ? undefined : nod!.pairs[variableIndex + 1]?.value
      const variables = records.find((r) => r.type === 'DICTIONARY' && valueOf(r, 5) === variableId)
      const field = (name: string, fallback: number) => {
        const vars = (variables ? [variables] : []).flatMap((r) =>
          r.pairs.flatMap((p, i) =>
            p.code === 3 && p.value.toUpperCase() === name ? [r.pairs[i + 1]?.value] : [],
          ),
        )
        if (vars.length > 1)
          throw new CadError('XREF_LAYER_POLICY', '外部参照系统变量重复：' + name)
        if (vars.length) {
          const record = records.find(
            (r) => r.type === 'DICTIONARYVAR' && valueOf(r, 5) === vars[0],
          )
          const value = record && valueOf(record, 1)
          if (!value || !/^\d+$/.test(value))
            throw new CadError('XREF_LAYER_POLICY', '外部参照系统变量无效：' + name)
          return Number(value)
        }
        const index = header?.pairs.findIndex((p) => p.code === 9 && p.value === '$' + name) ?? -1
        return index < 0 ? fallback : Number(header!.pairs[index + 1]!.value)
      }
      const index = header?.pairs.findIndex((p) => p.code === 9 && p.value === '$INSBASE') ?? -1
      const base = index < 0 ? [] : header!.pairs.slice(index + 1, index + 4)
      return {
        visretain: field('VISRETAIN', 1),
        visretainmode: field('VISRETAINMODE', 0),
        override: field('XREFOVERRIDE', 0),
        clipFrame: field('XCLIPFRAME', 2),
        base: {
          x: Number(base.find((p) => p.code === 10)?.value || 0),
          y: Number(base.find((p) => p.code === 20)?.value || 0),
          z: Number(base.find((p) => p.code === 30)?.value || 0),
        },
      }
    })(),
    extendedInserts: new Set(
      entities
        .filter(
          (r) =>
            r.type === 'INSERT' &&
            r.pairs.some((p) => p.code === 102 && p.value === '{ACAD_XDICTIONARY'),
        )
        .map((r) => valueOf(r, 5)!.toUpperCase()),
    ),
    bytes:
      adaptations.length || skipped.size || arrayAdaptations
        ? Buffer.concat([
            bytes.subarray(0, bom),
            Buffer.from(segments.filter((_, i) => !skipped.has(i)).join(''), 'latin1'),
          ])
        : bytes,
    expected,
    adaptations,
    inputEncoding: binary
      ? binaryLegacy
        ? 'binary-dxf-8bit-groups'
        : 'binary-dxf-16bit-groups'
      : 'text-dxf',
    textStyleNames: new Map(
      entities
        .filter((r) => ['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'].includes(r.type))
        .map((r) => [valueOf(r, 5)!.toUpperCase(), valueOf(r, 7) ?? 'Standard']),
    ),
    textSize: (() => {
      const header = records.find((r) => r.type === 'SECTION' && valueOf(r, 2) === 'HEADER')
      const index = header?.pairs.findIndex((p) => p.code === 9 && p.value === '$TEXTSIZE') ?? -1
      return index < 0 ? 2.5 : Number(header!.pairs[index + 1]!.value)
    })(),
    // STYLE strips the original file extension on import. Keep that source
    // field for independent resource verification; never substitute a font.
    styleFonts: new Map(
      records
        .filter((r) => r.type === 'STYLE')
        .map((r) => [
          valueOf(r, 5)!.toUpperCase(),
          Buffer.from(valueOf(r, 3) || '', 'latin1').toString('utf8'),
        ]),
    ),
    images: new Map<string, RasterSource>(
      entities
        .filter((r) => r.type === 'IMAGE')
        .map((r) => {
          const num = (code: number, fallback = 0) => Number(valueOf(r, code) ?? fallback)
          const point = (code: number) => ({ x: num(code), y: num(code + 10), z: num(code + 20) })
          const clip: { x: number; y: number }[] = []
          for (const p of r.pairs) {
            if (p.code === 14) clip.push({ x: Number(p.value), y: 0 })
            if (p.code === 24 && clip.length) clip.at(-1)!.y = Number(p.value)
          }
          return [
            valueOf(r, 5)!.toUpperCase(),
            {
              origin: point(10),
              u: point(11),
              v: point(12),
              size: { x: num(13), y: num(23) },
              clip,
              clipType: num(71, 1),
              clipping: !!num(280) && !!(num(70, 3) & 4),
              clipMode: num(290),
              visible: !!(num(70, 3) & 1),
              brightness: num(281, 50),
              contrast: num(282, 50),
              fade: num(283),
            },
          ]
        }),
    ),
    textFields: new Map<string, TextImportFields>(
      entities
        .filter((r) => ['TEXT', 'ATTRIB', 'ATTDEF'].includes(r.type))
        .map((r) => [
          valueOf(r, 5)!.toUpperCase(),
          {
            thickness: Number(valueOf(r, 39) || 0),
            embeddedMText: embeddedText.get(valueOf(r, 5)!.toUpperCase()),
            alignmentPoint:
              valueOf(r, 11) === undefined
                ? undefined
                : {
                    x: Number(valueOf(r, 11)),
                    y: Number(valueOf(r, 21) || 0),
                    z: Number(valueOf(r, 31) || 0),
                  },
          },
        ]),
    ),
    // Omitted DXF vertical justification means baseline (0). The reader's
    // constructor defaults to middle (2), notably affecting attached ATTRIB.
    textVerticalAlignments: new Map(
      entities
        .filter((r) => ['TEXT', 'ATTRIB', 'ATTDEF'].includes(r.type))
        .map((r) => [
          valueOf(r, 5)!.toUpperCase(),
          Number(valueOf(r, r.type === 'TEXT' ? 73 : 74) || 0),
        ]),
    ),
    // The upstream model drops the distinction between canvas-color, custom
    // true-color and frame-only MTEXT masks. Retain the original flag here.
    mtext: new Map<string, MTextImportFields>(
      entities
        .filter((r) => r.type === 'MTEXT')
        .map((r) => [
          valueOf(r, 5)!.toUpperCase(),
          {
            columns: mtextColumns.get(valueOf(r, 5)!.toUpperCase()),
            legacyColumns: legacyColumns.get(valueOf(r, 5)!.toUpperCase()),
            flags: Number(valueOf(r, 90) || 0),
            scale: Number(valueOf(r, 45) ?? 1.5),
            rgb: valueOf(r, 421) === undefined ? undefined : Number(valueOf(r, 421)),
            aci: valueOf(r, 63) === undefined ? undefined : Number(valueOf(r, 63)),
            transparency: Number(valueOf(r, 441) || 0),
            direction:
              valueOf(r, 11) === undefined
                ? ((mtextColumns.get(valueOf(r, 5)!.toUpperCase())?.frameDirection as
                    { x: number; y: number; z: number } | undefined) ?? {
                    x: Math.cos((Number(valueOf(r, 50) || 0) * Math.PI) / 180),
                    y: Math.sin((Number(valueOf(r, 50) || 0) * Math.PI) / 180),
                    z: 0,
                  })
                : {
                    x: Number(valueOf(r, 11)),
                    y: Number(valueOf(r, 21) || 0),
                    z: Number(valueOf(r, 31) || 0),
                  },
          },
        ]),
    ),
  }
}
