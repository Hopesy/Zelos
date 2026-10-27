import { createRequire } from 'node:module'
import { CadError, type RenderOptions } from './contracts.ts'

const require = createRequire(import.meta.url)
const { AcGeMatrix3d, AcGeBox2d } = require('@mlightcad/data-model')
const { AcPdfEntity, effectivePdfLayer } = require('@mlightcad/pdf-renderer')

/** Paper size/margins are in the FINAL, rotated view. Rotation is clockwise. */
export function createPrintPlan(print: RenderOptions) {
  const rotated = print.rotation === 90 || print.rotation === 270
  const widthMm = rotated ? print.paperHeightMm : print.paperWidthMm
  const heightMm = rotated ? print.paperWidthMm : print.paperHeightMm
  const m = print.marginsMm
  const margins =
    print.rotation === 90
      ? { left: m.top, right: m.bottom, top: m.right, bottom: m.left }
      : print.rotation === 180
        ? { left: m.right, right: m.left, top: m.bottom, bottom: m.top }
        : print.rotation === 270
          ? { left: m.bottom, right: m.top, top: m.left, bottom: m.right }
          : m
  const availableWidth = widthMm - margins.left - margins.right
  const availableHeight = heightMm - margins.top - margins.bottom
  const w = print.window.max.x - print.window.min.x
  const h = print.window.max.y - print.window.min.y
  const fit = Math.min(availableWidth / w, availableHeight / h)
  const scale =
    print.scale.mode === 'fit' ? fit : print.scale.mmPerDrawingUnit / print.scale.denominator
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(w) || !Number.isFinite(h))
    throw new CadError('PRINT_RANGE', '打印窗口或比例超出有效数值范围')
  if (scale * w > availableWidth + 1e-7 || scale * h > availableHeight + 1e-7)
    throw new CadError(
      'PRINT_DOES_NOT_FIT',
      '固定比例放不进指定图幅；请明确调整图幅或比例，不能自动缩小',
    )
  const left = margins.left + (availableWidth - w * scale) / 2
  const bottom = margins.bottom + (availableHeight - h * scale) / 2
  const matrix = [
    scale,
    0,
    0,
    scale,
    left - print.window.min.x * scale,
    bottom - print.window.min.y * scale,
  ]
  if (!matrix.every(Number.isFinite)) throw new CadError('PRINT_RANGE', '打印矩阵超出有效数值范围')
  return {
    ...print,
    actualMmPerDrawingUnit: scale,
    nativePageMm: { width: widthMm, height: heightMm },
    drawingToNativePaperMm: matrix,
    clipNativePaperMm: {
      min: { x: left, y: bottom },
      max: { x: left + w * scale, y: bottom + h * scale },
    },
    automaticPaddingFraction: 0,
    centered: true,
    rasterPolicy: print.colorMode === 'monochrome' ? 'grayscale-preserve-alpha' : 'source',
    transparencyPolicy: print.colorMode === 'monochrome' ? 'opaque-vectors' : 'source',
  }
}
export type PrintPlan = ReturnType<typeof createPrintPlan>

/**
 * All geometry reaches the PDF writer in paper millimetres. A tiny framing box
 * centered on the page forces pdf-renderer 1.7.4's natural mm:point mapping,
 * independent of drawing extents and its 2% fit padding. Our own explicit clip
 * below controls the selected window. Physical PDF measurements guard this
 * pinned upstream contract; no private methods or node_modules patches.
 */
export function identityPaperFrame(plan: PrintPlan) {
  const x = plan.nativePageMm.width / 2,
    y = plan.nativePageMm.height / 2
  return { min: { x: x - 0.001, y: y - 0.001 }, max: { x: x + 0.001, y: y + 0.001 } }
}

export function preparePlotRoots(roots: any[], db: any, plan: PrintPlan) {
  const layers = new Map<string, any>(
    [...db.tables.layerTable.newIterator()].map((l: any) => [l.name.toLowerCase(), l]),
  )
  const excluded: { handle: string; layer: string; reason: string }[] = []
  const lineweights = new WeakMap<object, number>()
  function filter(node: any, inherited?: string, insertWeight?: number) {
    const layerName = effectivePdfLayer(node.layerName, inherited)
    const layer = layers.get(layerName.toLowerCase())
    if (!node.visible || layer?.isOff || layer?.isFrozen || layer?.isPlottable === false) {
      node.visible = false
      excluded.push({
        handle: node.objectId,
        layer: layerName,
        reason: !layer
          ? 'invisible'
          : layer.isOff
            ? 'layer-off'
            : layer.isFrozen
              ? 'layer-frozen'
              : layer.isPlottable === false
                ? 'layer-no-plot'
                : 'invisible',
      })
      return
    }
    const source = node.objectId ? db.getObjectById(node.objectId) : undefined
    const insert = source?.dxfTypeName === 'INSERT' || !!node.insertName
    let weight = insertWeight
    if (source && typeof source.lineWeight === 'number') {
      const value = source.lineWeight
      const resolved = value === -1 ? layer?.lineWeight : value
      weight =
        resolved === -2
          ? (insertWeight ?? plan.defaultLineweightMm)
          : resolved >= 0
            ? resolved / 100
            : plan.defaultLineweightMm
      // Upstream emits width=0 for unresolved ByLayer/ByBlock traits. Resolve
      // against each plotted instance, after layer-0/INSERT inheritance. Child
      // entities overwrite this assignment without changing cached templates.
      node.forEachOp((op: object) => lineweights.set(op, weight!))
    }
    for (let i = 0; i < node.childCount; i++)
      filter(node.childAt(i), insert ? layerName : inherited, insert ? weight : insertWeight)
  }
  const [a, b, c, d, e, f] = plan.drawingToNativePaperMm
  const matrix = new AcGeMatrix3d().set(a, c, 0, e, b, d, 0, f, 0, 0, 1, 0, 0, 0, 0, 1)
  const plotted = roots.map((root) => root.fastDeepClone(false))
  for (const root of plotted) {
    filter(root)
    root.applyMatrix(matrix)
    root.forEachWorldOp((op: any, transform: any) => {
      if (op.style) {
        if (plan.colorMode === 'monochrome') {
          const value = op.style.paperBackground ? 1 : 0
          op.style.rgb = { r: value, g: value, b: value }
          op.style.opacity = 1
          if (op.kind === 'gradient') {
            op.c0 = op.c1 = { r: 0, g: 0, b: 0 }
            for (const strip of op.strips || []) strip.rgb = { r: 0, g: 0, b: 0 }
          }
        }
        if ('lineWidth' in op.style) {
          op.style.lineCap = plan.lineCap
          op.style.lineJoin = plan.lineJoin
          const t = transform?.elements
          const affineScale = t ? (Math.hypot(t[0], t[1]) + Math.hypot(t[4], t[5])) / 2 : 1
          if (!Number.isFinite(affineScale) || affineScale <= 0)
            throw new CadError('PRINT_TRANSFORM', '图元存在无效变换')
          // Collection uses INSUNITS=mm, so resolved CAD lineweights are mm.
          // Compensate the COMPLETE instance transform, including nested INSERTs.
          const mm =
            op.style.lineWidth > 0
              ? op.style.lineWidth
              : (lineweights.get(op) ?? plan.defaultLineweightMm)
          op.style.lineWidth = Math.max(mm, plan.minimumLineweightMm) / affineScale
          op.style.exactWidth = true
        }
      }
    })
  }
  // Keep CAD draw order, including background masks.
  plotted.sort((a, b) => a.drawOrder - b.drawOrder)
  const page = new AcPdfEntity()
  for (const root of plotted) page.addChild(root)
  const clip = new AcGeBox2d()
  clip.min.set(plan.clipNativePaperMm.min.x, plan.clipNativePaperMm.min.y)
  clip.max.set(plan.clipNativePaperMm.max.x, plan.clipNativePaperMm.max.y)
  page.setClipBox(clip)
  return { roots: [page], excluded }
}
