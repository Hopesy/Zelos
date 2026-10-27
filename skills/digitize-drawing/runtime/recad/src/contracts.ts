import { z } from 'zod'

const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict()
export const windowSchema = z
  .object({ min: point, max: point })
  .strict()
  .refine(
    (value) => value.max.x > value.min.x && value.max.y > value.min.y,
    '打印窗口必须具有正宽度和高度',
  )
export const renderSchema = z
  .object({
    paperWidthMm: z.number().finite().min(10).max(5000),
    paperHeightMm: z.number().finite().min(10).max(5000),
    window: windowSchema,
    marginsMm: z
      .object({
        left: z.number().finite().nonnegative(),
        right: z.number().finite().nonnegative(),
        top: z.number().finite().nonnegative(),
        bottom: z.number().finite().nonnegative(),
      })
      .strict()
      .default({ left: 5, right: 5, top: 5, bottom: 5 }),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
    scale: z
      .discriminatedUnion('mode', [
        z.object({ mode: z.literal('fit') }).strict(),
        z
          .object({
            mode: z.literal('fixed'),
            mmPerDrawingUnit: z.number().finite().positive(),
            denominator: z.number().finite().positive(),
          })
          .strict(),
      ])
      .default({ mode: 'fit' }),
    colorMode: z.enum(['monochrome', 'source']).default('monochrome'),
    lineCap: z.enum(['round', 'butt', 'square']).default('round'),
    lineJoin: z.enum(['round', 'miter', 'bevel']).default('round'),
    minimumLineweightMm: z.number().finite().positive().max(5).default(0.05),
    defaultLineweightMm: z.number().finite().positive().max(5).default(0.25),
    dpi: z.number().int().min(300).max(1200).default(300),
    png: z.boolean().default(true),
  })
  .strict()
  .refine(
    (v) =>
      v.marginsMm.left + v.marginsMm.right < v.paperWidthMm &&
      v.marginsMm.top + v.marginsMm.bottom < v.paperHeightMm,
    '页边距不能占满图幅',
  )
  .refine(
    (v) =>
      !v.png ||
      Math.ceil((v.paperWidthMm / 25.4) * v.dpi) * Math.ceil((v.paperHeightMm / 25.4) * v.dpi) <=
        150_000_000,
    '图幅在指定 DPI 下超过 1.5 亿像素；不能自动降低 DPI',
  )
export type RenderOptions = z.infer<typeof renderSchema>
export const requestSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('inspect'), measureBounds: z.boolean().optional() }).strict(),
  z.object({ operation: z.literal('readback') }).strict(),
  z.object({ operation: z.literal('render'), print: renderSchema }).strict(),
])
export type CadRequest = z.input<typeof requestSchema>
export const resourceSchema = z
  .object({
    fonts: z
      .array(
        z
          .object({
            file: z.string().min(1),
            names: z.array(z.string().min(1)).min(1),
            kind: z.enum(['font', 'shape']).default('font'),
            encoding: z.enum(['gbk', 'big5', 'shift_jis', 'cp949']).optional(),
            faceIndex: z.number().int().min(0).max(255).optional(),
            drawing: z.string().min(1).optional(),
          })
          .strict(),
      )
      .default([]),
    images: z
      .array(
        z
          .object({
            file: z.string().min(1),
            sourceName: z.string().min(1),
            drawing: z.string().min(1).optional(),
          })
          .strict(),
      )
      .default([]),
    xrefs: z
      .array(
        z
          .object({
            file: z.string().min(1),
            sourceName: z.string().min(1),
            parent: z.string().min(1).optional(),
          })
          .strict(),
      )
      .max(256)
      .default([]),
  })
  .strict()

export const capabilities = {
  format: 'XDTrace.RecadCapabilities',
  version: 21,
  maturity: 'experimental',
  operations: ['inspect', 'render', 'readback'],
  input: ['dwg', 'ascii-dxf', 'binary-dxf-8bit-groups', 'binary-dxf-16bit-groups'],
  output: ['pdf', 'png', 'readback-json'],
  layout: 'Model',
  rendering: ['fit-window', 'fixed-scale'],
  printPlanVersion: 1,
  colorModes: ['monochrome', 'source'],
  minimumDpi: 300,
  maxPixels: 150_000_000,
  independentCadVerification: true,
  productionReplacementReady: false,
  limitations: [
    'Ordinary source CAD jobs isolate bounded unsupported application objects, failed HATCH/REGION and BLOCKLOOKUPACTION records with per-object receipts; structural/CRC/section/critical failures remain blocking. Core strict mode, explicit bundles and final readback never certify recovery as complete parsing',
    'R2007 VLO-VL ASCII payloads retain typed data; other VLO/application payloads are omitted with handles and source hashes in source recovery mode, never executed',
    'Straight planar LEADER retains dimension styles, annotations and verified DSTYLE overrides, prints closed filled and DOT arrows; dimension-only overrides retain values without modifying saved leader geometry',
    'Saved anonymous dynamic-block representations can be plotted in source recovery mode with explicit unevaluated-program metadata; no editing/constraint solver is claimed',
    'Measured print suggestions retain all content and offer spatial regions and aspect-matched 300 DPI paper; they do not claim authored sheet frames and never silently discard distant geometry',
    '3DFACE plots saved visible edges in 2D wireframe, respecting hidden-edge flags and double-precision coordinates; no shaded 3D rendering or hidden-surface solver is claimed',
    'R2007 version-2 ASSOC2DCONSTRAINTGROUP retains five verified node types, graph connections and raw payload; printing uses saved geometry, not a constraint solver; unknown node types, broken graphs and pending evaluation fail explicitly',
    'Verified electrical-application INSERT dictionary/XRECORD records retain typed payloads and ownership receipts; unknown extensions still fail; final readback rejects business metadata until independent replay is supported',
    'Ordinary service CAD plotting defaults to best-effort text: bundled Noto Sans SC substitutes missing faces, uncovered glyphs leave spaces, unsupported text emits omission receipts; explicit resource bundles and readback remain strict; SHAPE libraries are not text substitutes',
    'Bundled DWG/DXF XREF loads explicit hashed dependencies, nested attachments and overlay non-propagation, model basepoints, affine/mirrored instances, scoped fonts/images and host VISRETAIN 0/1 layer properties; unknown INSERT extension programs and non-default XREFOVERRIDE/VISRETAINMODE fail explicitly',
    '2D block/XREF positive rectangular and simple polygon clipping supports nested affine instances, disabled filters and validated inverse matrices; inverse clips, depth planes, non-identity clip-space matrices, printed clip frames and clipped arrays remain explicit failures; final readback rejects block clipping until its semantics can be replayed',
    'XREF cache geometry never substitutes for missing dependencies; final readback rejects every external drawing reference, including unused and cached definitions',
    'Collected stroke/fill vector bounds use the final composed instance coordinates instead of repeatedly transformed AABBs; text/image/specialized operations retain conservative loaded-resource bounds',
    'Horizontal SHX TEXT/ATTRIB/ATTDEF percent underline/overline/strike toggles preserve pen advances, alignment bounds, spaces, mirrors, obliquing, negative-Z and block affine transforms; decorated custom TTF and vertical TEXT remain explicit failures',
    'MINSERT DXF/R2000/R2007/R2018 retains array dispatch, rotated unscaled spacing, repeated attributes, nested transforms and readback subclass grammar; per-array and total-instance limits apply',
    'Planar negative-Z single-line SHX placement is verified across 36 alignment/mirror cases; nonplanar TEXT remains unsupported',
    'SHX shapes/unifont, ordinary and extended BigFont, fractional arcs, dual-mode vertical writing are covered by explicit font fixtures; this is not universal font compatibility',
    'Extended BigFont signed basepoint drawing and unsigned cursor restoration are verified; nested extended calls, vertical MTEXT and vertical non-baseline alignment remain explicit failures',
    'SHX/TTF TEXT Aligned/Fit and combined entity/STYLE mirrors, explicit TTC faceIndex, and R2018 multiline attributes with masks/columns are supported',
    'MTEXT static/equal-height/manual-height columns preserve widths, gutters, flow, rotation and per-column masks; complete legacy XDATA/EED linked columns normalize to the same layout, ambiguous or broken links fail',
    'GROUP references to legacy linked child columns preserve original handles and source programs in readback without duplicate rendering',
    'Multiline attributes retain embedded styles, indexed/true-color masks, frames and three column modes; malformed embedded programs fail explicitly',
    'DWG ATTRIB STYLE/layer/flags verified on R2000–R2018 fixtures; original and remaining native statuses are retained; unresolved structural decode failures remain explicit',
    'Explicit print policy; no arbitrary CTB/STB equivalence',
    'Binary DXF R12/R2000/R2007/R2018 fixtures are verified, including R12 markerless geometry, attribute sequences and one-byte group envelopes; unresolved XREF and unsupported entities fail explicitly',
    'Complex A-aligned linetypes retain source text/shape STYLE, offsets, rotation and physical lineweights; missing definitions fail',
    'Monochrome uses black vectors and grayscale images; PNG retains antialiasing',
    'DXF/DWG MTEXT masks preserve rotation and authored column widths; monochrome makes all masks white, source mode preserves color',
    'PNG/JPEG IMAGE supports block instances, affine placement and polygon/inverse clipping; non-default brightness/contrast/fade still fail',
    'Model reachability filters unused definitions; unresolved DWG decoder omissions remain conservative failures',
    'Independent readback supplies evidence; the application must compare geometry/resources/GROUP and recompute topology, then separately review appearance',
    'Inspect measureBounds=true loads actual resources and collects layout before paper clipping; plain parserBounds remains a diagnostic estimate',
  ],
  dependencies: {
    dataModel: '1.15.2',
    dwgConverter: '3.15.2',
    libreDwg: '0.7.15',
    libreDwgWasm: '0.7.15-xdtrace-attr1-mask1-embedded1-eed1-constraint1-app1-recovery1',
    pdfRenderer: '1.7.4',
    shxParser: '1.4.5',
    bigFontCodec: '0.7.0',
  },
} as const

export class CadError extends Error {
  constructor(
    public code: string,
    message: string,
    public detail?: unknown,
  ) {
    super(message)
  }
}
