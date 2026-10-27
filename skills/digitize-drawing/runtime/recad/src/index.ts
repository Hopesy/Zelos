import { readFileSync, statSync, writeFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { collectedBounds } from './layout-bounds.ts'
import { suggestPlotRegions } from './plot-regions.ts'
import { textInkBounds } from './text/ink-bounds.ts'
import { installTextAffineWriter } from './text/affine-writer.ts'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  CadError,
  capabilities,
  requestSchema,
  renderSchema,
  resourceSchema,
  type CadRequest,
} from './contracts.ts'
import { readDrawing } from './reader.ts'
import { bindXrefs } from './xref.ts'
import { adaptBlockClips } from './block-clip.ts'
import { resourceAlias, resourcePath } from './resource-path.ts'
import { createPrintPlan, identityPaperFrame, preparePlotRoots } from './print-plan.ts'
import { installLineEndPolicy } from './print-style.ts'
import { PDFDocument, degrees } from 'pdf-lib'
import { adaptTextMasks } from './text-mask.ts'
import { prepareFont, ShxFonts, type FontResource } from './text/fonts.ts'
import { renderShxText, adaptShxTextRecords } from './text/render.ts'
import { restoreTextImports } from './text/imports.ts'
import { modelScope, modelPlotBounds } from './scope.ts'
import { readbackSnapshot } from './readback.ts'
import { normalizeLegacyColumns } from './legacy-columns.ts'
import { adaptLeaders } from './leader.ts'
import { adaptEmbeddedMText } from './embedded-mtext.ts'
import { installComplexLineTypes } from './line-type.ts'
import { renderShape } from './text/shape.ts'
import { adaptRasterImage, installRasterWriter } from './raster-image.ts'
import { fontLookupNames, resolveServerFonts, type ServerFonts } from './base-fonts.ts'
import { substituteMissingText, substituteUncoveredText } from './text/fallback.ts'
import { BestEffortText } from './text/best-effort.ts'

// Published ESM entry points contain extensionless imports. Use supported CJS
// entry points, except LibreDWG's WASM bootstrap which requires its ESM entry.
const require = createRequire(import.meta.url)
const { AcDbRenderingCache } = require('@mlightcad/data-model')
const { AcPdfRenderer, AcPdfFontManager, AcPdfEntity } = require('@mlightcad/pdf-renderer')
export { CadError, capabilities, requestSchema, renderSchema } from './contracts.ts'
export type { CadRequest, RenderOptions } from './contracts.ts'
export { decodeBundle, type ResourceBundle } from './bundle.ts'
export { catalogFingerprint } from './resource-path.ts'
export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
export const hashFile = (file: string) => sha256(readFileSync(file))
export function writeJson(file: string, value: unknown) {
  writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n')
  renameSync(file + '.tmp', file)
}

async function resources(manifest?: string, python?: string, requested?: Set<string>) {
  const raw = manifest ? readFileSync(manifest) : Buffer.from('{}')
  if (raw.length > 1024 * 1024) throw new CadError('RESOURCE_SIZE', '资源清单过大')
  const parsed = resourceSchema.parse(JSON.parse(raw.toString('utf8')))
  const root = manifest ? path.dirname(manifest) : '.'
  const fonts = new Map<string, FontResource>()
  const images = new Map<string, { file: string; bytes: Buffer; sha256: string }>()
  for (const entry of parsed.fonts) {
    const names = entry.names.map((name) => resourceAlias(entry.drawing, name))
    if (
      requested &&
      !names.some((name) => requested.has(name.toLowerCase())) &&
      entry.kind !== 'shape'
    )
      continue
    const file = resourcePath(root, entry.file),
      bytes = readFileSync(file)
    const record: FontResource = {
      canonical: names[0]!,
      file,
      bytes,
      sha256: sha256(bytes),
      encoding: entry.encoding,
      kind: entry.kind,
    }
    if (path.extname(file).toLowerCase() === '.ttc') {
      if (entry.faceIndex === undefined)
        throw new CadError('FONT_FACE_REQUIRED', 'TTC 必须明确指定 faceIndex：' + entry.names[0])
      if (!python) throw new CadError('PRINT_RUNTIME', 'TTC 字体提取需要 Python fontTools')
      const script = fileURLToPath(new URL('../scripts/extract_font_face.py', import.meta.url))
      const extracted = await promisify(execFile)(
        python,
        ['-I', '-B', script, file, String(entry.faceIndex)],
        {
          windowsHide: true,
          timeout: 30000,
          maxBuffer: 90 * 1024 * 1024,
        },
      ).catch((e) => {
        throw new CadError(
          'FONT_FACE_INVALID',
          'TTC 字体提取失败：' + entry.names[0],
          String(e.stderr || e.message).slice(-2000),
        )
      })
      record.bytes = Buffer.from(extracted.stdout, 'base64')
      record.faceIndex = entry.faceIndex
      record.derivedSha256 = sha256(record.bytes)
    } else if (entry.faceIndex !== undefined)
      throw new CadError('FONT_FACE_INVALID', 'faceIndex 仅适用于 TTC')
    for (const alias of names) {
      if (fonts.has(alias.toLowerCase())) throw new CadError('FONT_ALIAS', '字体别名重复：' + alias)
      fonts.set(alias.toLowerCase(), record)
    }
  }
  for (const entry of parsed.images) {
    const name = resourceAlias(entry.drawing, entry.sourceName)
    if (images.has(name)) throw new CadError('IMAGE_ALIAS', '图片引用重复')
    const file = resourcePath(root, entry.file),
      bytes = readFileSync(file)
    images.set(name, { file, bytes, sha256: sha256(bytes) })
  }
  return { fonts, images, manifestSha256: sha256(raw) }
}

// Deliberately conservative until entity-specific visual regression coverage grows.
const supported = new Set([
  'LINE',
  'LWPOLYLINE',
  'POLYLINE',
  'ARC',
  'CIRCLE',
  'ELLIPSE',
  'POINT',
  'SOLID',
  'TRACE',
  '3DFACE',
  'HATCH',
  'TEXT',
  'MTEXT',
  'ATTDEF',
  'ATTRIB',
  'INSERT',
  'IMAGE',
  'DIMENSION',
  'LEADER',
  'MLINE',
  'SPLINE',
  'SHAPE',
])

export async function runCad(options: {
  source: string
  output: string
  request: CadRequest
  resources?: string
  python?: string
  serverFonts?: ServerFonts
  recovery?: 'strict' | 'best-effort'
}) {
  const started = performance.now()
  const request = requestSchema.parse(options.request)
  const recover = options.recovery === 'best-effort' && request.operation !== 'readback'
  const drawing = await readDrawing(options.source, recover)
  const xrefDependencies = await bindXrefs(
    drawing,
    options.resources,
    request.operation === 'readback',
  )
  const {
    db,
    sourceSha256,
    isDwg,
    dxf,
    dwgStats,
    dwgDecoder,
    dwgTextRecoveries,
    dwgTextWarnings,
    textFields,
    mtext,
    images,
    textStyleNames,
    textVerticalAlignments,
    expected,
  } = drawing
  const legacyColumns = normalizeLegacyColumns(db, mtext, request.operation === 'readback')
  const blocks: any[] = [...db.tables.blockTable.newIterator()]
  const model = db.tables.blockTable.modelSpace
  const entities: any[] = [...model.newIterator()]
  if (!entities.length) throw new CadError('EMPTY_MODEL', '模型空间没有图元')
  const all: any[] = blocks.flatMap((b) => [...b.newIterator()])
  const attributes: any[] = all.flatMap((e) =>
    typeof e.attributeIterator === 'function' ? [...e.attributeIterator()] : [],
  )
  const allRecords: any[] = [...all, ...attributes]
  for (const record of allRecords) {
    const embedded = textFields.get(String(record.objectId).toUpperCase())?.embeddedMText
    if (embedded) record.xdtraceMText = embedded
  }
  const scope = modelScope(db)
  const records = request.operation === 'readback' ? allRecords : scope.records
  const blockClipAdaptations = adaptBlockClips(
    records,
    drawing.blockClips,
    drawing.extendedInserts,
    drawing.xrefSettings.clipFrame,
    request.operation === 'readback',
    drawing.blockMetadata,
  )
  const activeHandles = new Set(records.map((e: any) => String(e.objectId).toUpperCase()))
  const activeBlocks = new Set(scope.blocks.map((b: any) => String(b.objectId).toUpperCase()))
  const textPlacementAdaptations: { handle: string; from: number; to: number }[] = []
  for (const entity of records) {
    const declaredStyle = textStyleNames.get(String(entity.objectId).toUpperCase())
    if (declaredStyle === 'Standard' && !entity.styleName) entity.styleName = declaredStyle
    const alignment = textVerticalAlignments.get(String(entity.objectId).toUpperCase())
    if (alignment === undefined) continue
    if (![0, 1, 2, 3].includes(alignment))
      throw new CadError('TEXT_ALIGNMENT', 'DXF 文字垂直对齐值无效：' + entity.objectId)
    if (entity.verticalMode !== alignment) {
      textPlacementAdaptations.push({
        handle: entity.objectId,
        from: entity.verticalMode,
        to: alignment,
      })
      entity.verticalMode = alignment
    }
  }
  const warnings: { code: string; detail: any }[] = dwgTextWarnings.filter((w: any) =>
    activeHandles.has(String(w.detail.handle).toUpperCase()),
  )
  const textFieldAdaptations = restoreTextImports(records, textFields)
  const embeddedMTextAdaptations = adaptEmbeddedMText(records)
  const leaderAdaptations = adaptLeaders(records, db)
  const actualHandles = new Set(allRecords.map((e) => String(e.objectId).toUpperCase()))
  const missing =
    expected.filter(
      (e) =>
        !actualHandles.has(e.handle!.toUpperCase()) &&
        !legacyColumns.consumed.has(e.handle!.toUpperCase()),
    ) || []
  const relevantMissing = missing.filter(
    (e) =>
      !e.paperSpace &&
      e.visible &&
      scope.visibleLayer(e.layer) &&
      (!e.owner || activeBlocks.has(String(e.owner).toUpperCase())),
  )
  if (relevantMissing.length) warnings.push({ code: 'ENTITY_LOSS', detail: relevantMissing })
  if (
    dwgStats?.unknownEntityCount &&
    !(
      recover &&
      drawing.decodeIssues.filter((r) => r.quarantined && r.entity).length >=
        dwgStats.unknownEntityCount
    )
  )
    warnings.push({ code: 'UNKNOWN_DWG_ENTITIES', detail: dwgStats })
  const unknown = records.filter((e) => !supported.has(e.dxfTypeName))
  const unsupportedOmissions = recover
    ? unknown.map((e) => ({
        handle: e.objectId,
        type: e.dxfTypeName,
        sourceSha256,
        reason: 'Unsupported graphical entity omitted from source plot',
      }))
    : []
  if (recover) for (const e of unknown) e.worldDraw = () => undefined
  if (unknown.length && !recover)
    warnings.push({
      code: 'UNSUPPORTED_ENTITIES',
      detail: unknown.map((e) => ({ handle: e.objectId, type: e.dxfTypeName })),
    })
  const xrefs = scope.blocks.filter((b) => b.isUnresolvedXref)
  if (xrefs.length) warnings.push({ code: 'UNSUPPORTED_XREF', detail: xrefs.map((b) => b.name) })
  const styles = [...db.tables.textStyleTable.newIterator()].map((s: any) => ({
    name: s.name,
    ...s.textStyle,
  }))
  const plottedBounds = modelPlotBounds(db, scope.visibleLayer)
  const typeCounts: Record<string, number> = {}
  for (const entity of entities)
    typeCounts[entity.dxfTypeName] = (typeCounts[entity.dxfTypeName] || 0) + 1
  const report: any = {
    format: 'XDTrace.RecadResult',
    version: 1,
    legacyColumnAdaptations: legacyColumns.adaptations,
    operation: request.operation,
    status: 'inspected',
    sourceSha256,
    xrefDependencies,
    blockClipAdaptations,
    blockMetadata: [...drawing.blockMetadata]
      .filter(([handle]) => activeHandles.has(handle))
      .map(([handle, data]) => ({ handle, ...data })),
    engine: capabilities.dependencies,
    runtime: { node: process.version, platform: process.platform },
    layout: 'Model',
    modelEntityCount: entities.length,
    entityTypes: typeCounts,
    attributes: attributes.map((e) => ({
      handle: e.objectId,
      text: e.textString,
      embeddedMText: e.xdtraceMText,
      tag: e.tag,
      styleName: e.styleName,
      layer: e.layer,
      invisible: e.isInvisible,
      constant: e.isConst,
      preset: e.isPreset,
      verifiable: e.isVerifiable,
      lockPosition: e.lockPositionInBlock,
    })),
    textStyles: styles,
    drawingSettings: {
      insunits: db.insunits,
      ltscale: db.ltscale,
      celtscale: db.celtscale,
      lwdisplay: db.lwdisplay,
    },
    layers: [...db.tables.layerTable.newIterator()].map((layer: any) => ({
      name: layer.name,
      linetype: layer.linetype,
      lineWeight: layer.lineWeight,
      off: layer.isOff,
      frozen: layer.isFrozen,
      plottable: layer.isPlottable,
    })),
    dwgStats,
    dwgDecoder,
    importAdaptations: dxf?.adaptations || [],
    constraintGroups: drawing.constraintGroups,
    applicationObjects: drawing.applicationObjects,
    recovery: recover ? 'best-effort' : 'strict',
    decodeIssues: drawing.decodeIssues,
    omissions: [
      ...unsupportedOmissions,
      ...drawing.decodeIssues
        .filter((r) => r.quarantined)
        .map((r) => ({
          ...r,
          sourceSha256,
          usedByModel: r.entity ? activeBlocks.has(r.owner) : null,
          reason: 'Record isolated after native object decode failure',
        })),
      ...drawing.applicationObjects
        .filter((r) => r.disposition === 'ignored-tianzheng')
        .map((r) => ({
          type: r.type,
          handle: r.handle,
          sourceSha256: r.sourceSha256,
          reason: 'Tianzheng configuration excluded; raw payload archived',
        })),
    ],
    leaderAdaptations,
    inputEncoding: dxf?.inputEncoding ?? 'dwg',
    textPlacementAdaptations,
    textFieldAdaptations,
    embeddedMTextAdaptations,
    dwgTextRecoveries,
    warnings,
    scope: {
      activeHandles: [...activeHandles],
      activeBlocks: [...activeBlocks],
      ignoredRecordCount: allRecords.length - records.length,
      unusedMissingEntities: missing.filter((e) => !relevantMissing.includes(e)),
      unusedTextWarnings: dwgTextWarnings.filter((w) => !warnings.includes(w)),
    },
    parserBounds: plottedBounds.bounds,
    invalidBounds: plottedBounds.invalid,
    boundsUse:
      'Visible model instances only; text extents remain a diagnostic estimate for Agent review',
    renderProfile: {
      circleSides: 1000,
      monochromeTextMasks: 'white',
      imageTransforms: 'full-affine',
    },
    artifacts: [],
    verification: { independentCadVerification: false, productionReplacementReady: false },
  }
  if (request.operation === 'readback') {
    if (isDwg) throw new CadError('READBACK_FORMAT', '最终交付核验要求 DXF 输入')
    if (missing.length || warnings.length)
      throw new CadError('READBACK_LOSS', '独立重读存在未读取或未支持内容', { missing, warnings })
    for (const style of db.tables.textStyleTable.newIterator()) {
      const font = dxf?.styleFonts.get(String(style.objectId).toUpperCase())
      if (font !== undefined) style.fileName = font
      // DXF STYLE reader stores code 50 in degrees; its writer expects radians.
      style.obliquingAngle = (style.obliquingAngle * Math.PI) / 180
    }
    adaptTextMasks(records, dxf!.mtext)
    const file = path.join(options.output, 'readback.json')
    writeJson(file, readbackSnapshot(db, sourceSha256, dxf!.textSize))
    report.status = 'readback'
    report.artifacts.push({
      name: 'readback.json',
      sha256: hashFile(file),
      bytes: statSync(file).size,
    })
    report.verification = {
      independentCadVerification: false,
      productionReplacementReady: false,
      purpose:
        'Independent parser evidence; caller must compare final geometry, resources, GROUP and topology.',
    }
  }
  if (
    request.operation === 'render' ||
    (request.operation === 'inspect' && request.measureBounds)
  ) {
    for (const entity of allRecords)
      if (!activeHandles.has(String(entity.objectId).toUpperCase()))
        entity.worldDraw = () => undefined
    const print =
      request.operation === 'render'
        ? request.print
        : renderSchema.parse({
            paperWidthMm: 297,
            paperHeightMm: 210,
            window: { min: { x: 0, y: 0 }, max: { x: 297, y: 210 } },
            png: false,
          })
    const plan = createPrintPlan(print)
    installLineEndPolicy(print)
    if (warnings.length)
      throw new CadError(warnings[0]!.code, '图纸包含尚未验证或未完整读取的内容', warnings)
    if (report.omissions.length)
      warnings.push({ code: 'CAD_OBJECT_OMISSIONS', detail: { records: report.omissions.length } })
    report.textMaskAdaptations = adaptTextMasks(records, mtext)
    const requestedFonts = new Set<string>()
    const requestStyle = (style: any) => {
      for (const name of [style?.font, style?.bigFont])
        if (name) requestedFonts.add(String(name).toLowerCase())
    }
    for (const record of records) {
      if (record.getTextStyle) requestStyle(record.getTextStyle())
      if (record.xdtraceMText)
        requestStyle(db.tables.textStyleTable.getAt(record.xdtraceMText.styleName)?.textStyle)
      for (const m of String(record.xdtraceMText?.text || record.contents || '').matchAll(
        /\\[fF]([^;|]+)[^;]*;/g,
      ))
        requestedFonts.add(m[1]!.toLowerCase())
    }
    for (const lt of db.tables.linetypeTable.newIterator())
      if (scope.lineTypes.has(lt.name.toLowerCase()))
        for (const part of lt.getAttrWithoutException('pattern') || [])
          if (part.elementTypeFlag & 6)
            requestStyle(
              (part.styleObjectId
                ? db.getObjectById(part.styleObjectId)
                : db.tables.textStyleTable.getAt(part.style)
              )?.textStyle,
            )
    const assets = await resources(
      options.resources,
      options.python,
      options.serverFonts ? fontLookupNames(requestedFonts) : requestedFonts,
    )
    if (options.serverFonts) {
      report.fontPolicy = await resolveServerFonts(
        assets.fonts,
        requestedFonts,
        options.serverFonts,
        async (catalog, names) => (await resources(catalog, options.python, names)).fonts,
      )
      report.fontSubstitutions = report.fontPolicy.substitutions
      if (options.serverFonts.missingText) {
        if (
          !['noto-sans-sc', 'best-effort'].includes(options.serverFonts.missingText) ||
          options.serverFonts.bundled === false
        )
          throw new CadError('FONT_FALLBACK_POLICY', '缺字处理需要启用内置字体包并选择有效策略')
        const substitutions = await substituteMissingText(
          db,
          records,
          scope.lineTypes,
          assets.fonts,
          async (catalog, names) => (await resources(catalog, options.python, names)).fonts,
          options.serverFonts.missingText === 'best-effort',
        )
        report.fontPolicy.missingText = options.serverFonts.missingText
        report.fontPolicy.substitutions.push(...substitutions)
        report.fontPolicy.resolution.push(...substitutions)
      }
    }
    const usedFonts = new Map<string, { name: string; file: string; sha256: string }>()
    const markFontUsed = (entry: FontResource) =>
      usedFonts.set(entry.canonical, {
        name: entry.displayName || entry.canonical,
        file: path.basename(entry.file),
        sha256: entry.sha256,
        ...(entry.faceIndex === undefined
          ? {}
          : { faceIndex: entry.faceIndex, derivedSha256: entry.derivedSha256 }),
      })
    const shxFonts = new ShxFonts(assets.fonts, markFontUsed)
    const rasterClips = installRasterWriter()
    installTextAffineWriter()
    const mapping: Record<string, string> = {}
    for (const style of styles) {
      const entry = assets.fonts.get(String(style.font).toLowerCase())
      if (entry) mapping[style.font] = entry.canonical
    }
    for (const [alias, entry] of assets.fonts) mapping[alias] = entry.canonical
    const fontManager = new AcPdfFontManager(async (name: string) => {
      const entry = assets.fonts.get(name.toLowerCase())
      if (!entry || path.extname(entry.file).toLowerCase() === '.shx') return undefined
      markFontUsed(entry)
      return new Uint8Array(entry.bytes)
    })
    // Load configured faces BEFORE collecting geometry. Any later vector fallback
    // fails visibly, rather than returning empty glyphs during warm-up.
    for (const entry of new Set(assets.fonts.values())) {
      if (path.extname(entry.file).toLowerCase() === '.shx') continue
      prepareFont(entry)
      if (!(await fontManager.load(entry.canonical)))
        throw new CadError('FONT_INVALID', '无法解析字体：' + entry.canonical)
    }
    const bestEffort =
      options.serverFonts?.missingText === 'best-effort'
        ? new BestEffortText(db, shxFonts, fontManager)
        : undefined
    if (options.serverFonts?.missingText) {
      const replacements = substituteUncoveredText(
        db,
        records,
        assets.fonts,
        fontManager,
        !!bestEffort,
      )
      report.fontPolicy.substitutions.push(...replacements)
      report.fontPolicy.resolution.push(...replacements)
      for (const [alias, entry] of assets.fonts) mapping[alias] = entry.canonical
    }
    if (bestEffort) {
      report.textOmissions = bestEffort.omissions
      for (const entity of records) {
        bestEffort.withEntity(entity, () => {
          try {
            adaptShxTextRecords([entity], shxFonts)
          } catch (error) {
            bestEffort.recover(error, entity.getTextStyle?.())
            entity.worldDraw = (renderer: any) => renderer.group([])
          }
        })
        const draw = entity.worldDraw.bind(entity)
        entity.worldDraw = (renderer: any, ...args: any[]) =>
          bestEffort.withEntity(entity, () => {
            try {
              return draw(renderer, ...args)
            } catch (error) {
              if (!['TEXT', 'ATTRIB', 'ATTDEF', 'MTEXT'].includes(entity.dxfTypeName)) throw error
              bestEffort.recover(error, entity.getTextStyle?.())
              return renderer.group([])
            }
          })
      }
    } else adaptShxTextRecords(records, shxFonts)
    report.resourceFingerprint = sha256(
      Buffer.from(
        JSON.stringify({
          manifest: assets.manifestSha256,
          fontPolicy: report.fontPolicy,
          fonts: [...assets.fonts].map(([name, e]) => [name, e.sha256, e.derivedSha256]),
          images: [...assets.images].map(([name, e]) => [name, e.sha256]),
          xrefs: xrefDependencies,
        }),
      ),
    )
    for (const entity of records) {
      const text = entity.xdtraceMText?.text || entity.textString || entity.contents || ''
      for (const match of (entity.dxfTypeName === 'MTEXT' || entity.xdtraceMText
        ? String(text)
        : ''
      ).matchAll(/\\[fF]([^;|]+)[^;]*;/g)) {
        const entry = assets.fonts.get(match[1]!.toLowerCase())
        if (!entry) throw new CadError('FONT_MISSING', '多行文字引用了未配置字体：' + match[1])
        mapping[match[1]!] = entry.canonical
      }
      if (entity.dxfTypeName !== 'IMAGE') continue
      const entry = assets.images.get(entity.imageFileName)
      if (!entry) throw new CadError('IMAGE_MISSING', '图片资源未配置：' + entity.imageFileName)
      const ext = path.extname(entry.file).toLowerCase()
      if (!['.png', '.jpg', '.jpeg'].includes(ext))
        throw new CadError('IMAGE_FORMAT', '仅支持已验证的 PNG/JPEG 资源')
      adaptRasterImage(
        entity,
        images.get(String(entity.objectId).toUpperCase())!,
        new Uint8Array(entry.bytes),
        ext === '.png' ? 'png' : 'jpg',
        rasterClips,
      )
    }
    const renderer = new (class extends AcPdfRenderer {
      area(area: any) {
        const color = this.subEntityTraits.color
        const background =
          this.subEntityTraits.isBackgroundFill || (color?.isByColor && color.RGB === 0xffffff)
        const entity = super.area(area)
        if (background)
          entity.forEachOp((op: any) => {
            if (op.style) op.style.paperBackground = true
          })
        return entity
      }
      mtext(data: any, style: any, delay?: boolean) {
        // Empty attribute/text records are valid and have no glyph work. The
        // upstream vector fallback otherwise schedules an empty async result
        // on every collection pass, preventing a truthful settled check.
        if (!String(data.text || data.contents || '').trim()) return this.group([])
        if (bestEffort) {
          try {
            return renderShxText(this, data, style, shxFonts, fontManager)
          } catch (error) {
            bestEffort.recover(error, style, data)
            return this.group([])
          }
        }
        if (
          data.drawingDirection === 2 ||
          data.drawingDirection === 3 ||
          style.standardFlag & 4 ||
          /\\[fF]@/.test(data.text) ||
          /\\p[^;]*q[jd]/.test(data.text)
        )
          throw new CadError(
            'TEXT_LAYOUT_UNSUPPORTED',
            '多行文字的竖排、反向、样式镜像或分散对齐尚未核验',
          )
        if (data.columns || shxFonts.handles(data, style))
          return renderShxText(this, data, style, shxFonts, fontManager)
        return super.mtext(data, style, delay)
      }
      shape(data: any, style: any) {
        return renderShape(this, data, style, shxFonts)
      }
    })()
    if (bestEffort)
      renderer.xdtraceTextFilter = (text: string, style: any, inline?: string, data?: any) =>
        bestEffort.filter(text, style, inline, data)
    AcPdfRenderer.prepareExport()
    // Physical lineweights are collected in millimetres, then protected from
    // plot/INSERT scale in preparePlotRoots. Geometry still uses drawing units.
    renderer.insunits = 4
    renderer.ltscale = db.ltscale
    renderer.celtscale = db.celtscale
    renderer.showLineWeight = true
    renderer.configureExport({
      paper: { widthMm: plan.nativePageMm.width, heightMm: plan.nativePageMm.height },
      fitBox: identityPaperFrame(plan),
      background: 'none',
      textMode: 'text',
      fontMapping: mapping,
      embedTextActualText: true,
      glyphProvider: {
        renderMText(data: any, style: any) {
          if (!String(data.text || data.contents || '').trim())
            return {
              primitives: { triangles: new Float32Array(), polylines: new Float32Array() },
              actualText: '',
              box: { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } },
            }
          throw new CadError(
            'FONT_GLYPHS_UNSUPPORTED',
            '字体缺失、缺字或排版需要字形引擎：' + style.font,
          )
        },
        renderShape() {
          throw new CadError('SHAPE_UNSUPPORTED', 'SHX/SHAPE 字形引擎尚未接入')
        },
      },
    })
    renderer.textFontManager = fontManager
    renderer.currentBackgroundColor = 0xffffff
    renderer.changeForeground(0x000000)
    renderer.context.database = db
    const shapeOmissions = new Set<string>()
    const shapeGroups = new Map<string, any>()
    installComplexLineTypes(
      renderer,
      db,
      recover
        ? (detail) => {
            const key = JSON.stringify(detail)
            if (!shapeOmissions.has(key)) {
              shapeOmissions.add(key)
              const { position, ...rest } = detail
              const groupKey = JSON.stringify(rest)
              let group = shapeGroups.get(groupKey)
              if (!group) {
                group = { ...rest, sourceSha256, uniqueLocalPlacements: 0, samplePositions: [] }
                shapeGroups.set(groupKey, group)
                report.omissions.push(group)
              }
              group.uniqueLocalPlacements++
              if (group.samplePositions.length < 16) group.samplePositions.push(position)
            }
          }
        : undefined,
    )
    let roots: any[] = []
    let settled = false
    try {
      // Each pass waits for pending image/geometry work before nested INSERT
      // templates are rebuilt. See upstream AcPdfPaperSpaceExport.collectBlockRoots.
      for (let pass = 0; pass < 4; pass++) {
        AcDbRenderingCache.instance.clear()
        renderer.resetCollected()
        renderer.beginCollectPass()
        roots = []
        for (const entity of entities) {
          const drawable = entity.worldDraw(renderer)
          if (drawable instanceof AcPdfEntity) {
            drawable.objectId ||= entity.objectId
            drawable.layerName ||= entity.layer
            drawable.entityType = entity.dxfTypeName
            roots.push(drawable)
          }
        }
        const deferred = renderer.endCollectPass()
        await renderer.awaitPending()
        if (!deferred) {
          settled = true
          break
        }
      }
      const modelImages = records.filter((e) => e.dxfTypeName === 'IMAGE' && e.isImageShown)
      let imageOps = 0,
        drawOps = 0
      for (const root of roots)
        root.forEachOp((op: any) => {
          drawOps++
          if (op.kind === 'image') imageOps++
        })
      if (!drawOps) throw new CadError('EMPTY_RENDER', '模型空间没有可绘制内容')
      if (imageOps < modelImages.length)
        throw new CadError('IMAGE_LOSS', '图片未完整进入 PDF 绘制指令')
      if (!settled) throw new CadError('RENDER_UNSETTLED', '嵌套图形或字体未完成加载')
      const bounds = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } }
      const textInk = textInkBounds(fontManager)
      report.layoutObjects = []
      for (const root of roots) {
        if (root.box.isEmpty()) continue
        const box = collectedBounds(root, textInk)
        if ([box.min.x, box.min.y, box.max.x, box.max.y].every(Number.isFinite))
          report.layoutObjects.push({
            handle: root.objectId,
            type: root.entityType,
            layer: root.layerName,
            bounds: box,
          })
        bounds.min.x = Math.min(bounds.min.x, box.min.x)
        bounds.min.y = Math.min(bounds.min.y, box.min.y)
        bounds.max.x = Math.max(bounds.max.x, box.max.x)
        bounds.max.y = Math.max(bounds.max.y, box.max.y)
      }
      if (![bounds.min.x, bounds.min.y, bounds.max.x, bounds.max.y].every(Number.isFinite))
        throw new CadError('BOUNDS_INVALID', '实际排版后的绘图边界无效')
      report.layoutBounds = bounds
      report.suggestedPrint = suggestPlotRegions(roots, textInk, bounds)
      if (bestEffort?.omissions.length)
        report.warnings.push({
          code: 'TEXT_OMISSIONS',
          detail: {
            records: bestEffort.omissions.length,
            message: '部分文字已留空或跳过，详见 textOmissions',
          },
        })
      if (report.omissions.length) {
        const warning = report.warnings.find((w: any) => w.code === 'CAD_OBJECT_OMISSIONS')
        if (warning) warning.detail.records = report.omissions.length
        else
          report.warnings.push({
            code: 'CAD_OBJECT_OMISSIONS',
            detail: { records: report.omissions.length },
          })
      }
      report.boundsUse =
        'layoutBounds includes final vector coordinates and loaded-font glyph ink; block clips intersect per-drawable bounds, with conservative resource boxes for specialized operations, before paper clipping; parserBounds is a diagnostic estimate'
      if (request.operation === 'inspect') {
        report.fonts = [...usedFonts.values()]
        report.shxCoverage = shxFonts.audit()
        report.resourcesManifestSha256 = assets.manifestSha256
        report.images = [...assets.images].map(([name, e]) => ({ name, sha256: e.sha256 }))
        report.elapsedMs = performance.now() - started
        report.memory = process.memoryUsage()
        if (hashFile(options.source) !== sourceSha256)
          throw new CadError('SOURCE_CHANGED', '处理期间输入文件发生变化')
        return report
      }
      const prepared = preparePlotRoots(roots, db, plan)
      report.excludedFromPlot = prepared.excluded
      const boundPlan = {
        format: 'XDTrace.PrintPlan',
        version: 1,
        sourceSha256,
        dwgDecoder,
        resourcesManifestSha256: assets.manifestSha256,
        resourceFingerprint: report.resourceFingerprint,
        fontPolicy: report.fontPolicy,
        fontSubstitutions: report.fontSubstitutions,
        textOmissions: report.textOmissions,
        recovery: report.recovery,
        omissions: report.omissions,
        decodeIssues: report.decodeIssues,
        fonts: [...usedFonts.values()],
        shxCoverage: shxFonts.audit(),
        images: [...assets.images].map(([name, e]) => ({ name, sha256: e.sha256 })),
        plan,
      }
      const planFile = path.join(options.output, 'print-plan.json')
      writeJson(planFile, boundPlan)
      report.printPlanSha256 = hashFile(planFile)
      report.artifacts.push({
        name: 'print-plan.json',
        sha256: report.printPlanSha256,
        bytes: statSync(planFile).size,
      })
      // The UMD renderer bundles its own pdf-lib classes. Exchange bytes across
      // that boundary, never a PDFDocument from another module instance.
      const doc = await PDFDocument.load(await renderer.exportAsync(prepared.roots))
      doc.setProducer('XDTrace Recad print service')
      doc.getPage(0).setRotation(degrees(print.rotation))
      const pdf = await doc.save()
      const file = path.join(options.output, 'drawing.pdf')
      writeFileSync(file + '.tmp', pdf)
      renameSync(file + '.tmp', file)
      report.artifacts.push({ name: 'drawing.pdf', sha256: sha256(pdf), bytes: pdf.length })
    } finally {
      AcDbRenderingCache.instance.clear()
    }
    report.status = 'rendered'
    report.print = plan
    report.fonts = [...usedFonts.values()]
    report.shxCoverage = shxFonts.audit()
    report.resourcesManifestSha256 = assets.manifestSha256
    report.images = [...assets.images].map(([name, e]) => ({ name, sha256: e.sha256 }))
  }
  if (hashFile(options.source) !== sourceSha256)
    throw new CadError('SOURCE_CHANGED', '处理期间输入文件发生变化')
  report.elapsedMs = performance.now() - started
  report.memory = process.memoryUsage()
  return report
}
