import { CadError } from './contracts.ts'

/** Recover STYLE references before freeing the DWG database. The JS converter
 * otherwise discards the reference and the renderer guesses Standard. */
export function captureDwgLineTypes(model: any, lib: any, pointer: number) {
  for (const line of model.tables.LTYPE.entries) {
    const obj = lib.dwg_resolve_handle(pointer, BigInt('0x' + line.handle))
    const tio = obj && lib.dwg_object_to_object_tio(obj)
    const count = tio && lib.dwg_dynapi_entity_data(tio, 'numdashes')
    const raw = tio && lib.dwg_dynapi_entity_data(tio, 'dashes')
    const dashes = raw ? lib.dwg_ptr_to_ltype_dash_array(raw, count) : []
    for (let i = 0; i < dashes.length; i++) {
      const dash = dashes[i],
        part = line.pattern[i]
      if (!(dash.shape_flag & 6)) continue
      const style = dash.style && lib.dwg_ref_object(pointer, dash.style)
      const st = style && lib.dwg_object_to_object_tio(style)
      const name = st && lib.dwg_dynapi_entity_data(st, 'name')
      if (dash.style) part.styleObjectId = lib.dwg_ref_get_id(dash.style)
      if (name) part.style = name
      // Retain exact content; a linetype description is never a text fallback.
      part.text = dash.text
    }
  }
}

type Point = { x: number; y: number }
/** CAD A-aligned pattern: the first/last dash share the remainder; a complex
 * element is inserted after its own dash/gap, with authored baseline offsets. */
export function walkCadLineType(points: Point[], pattern: any[], scale: number) {
  const strokes: Point[][] = [],
    placements: any[] = []
  const distances = [0]
  for (let i = 1; i < points.length; i++)
    distances.push(
      distances[i - 1]! +
        Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y),
    )
  const total = distances.at(-1)!
  const cycle = pattern.reduce((n, p) => n + Math.abs(p.elementLength) * scale, 0)
  if (!Number.isFinite(cycle) || cycle <= 1e-10 || !Number.isFinite(scale) || scale <= 0)
    throw new CadError('LINETYPE_PATTERN', '线型周期或比例无效')
  const repeats = Math.floor((total + 1e-9) / cycle)
  if (repeats > 100000) throw new CadError('LINETYPE_COMPLEXITY', '线型重复次数超出限制')
  if (!repeats) return { strokes: [points], placements }
  if (!(pattern[0]?.elementLength > 0))
    throw new CadError('LINETYPE_ALIGNMENT', 'A 型线型必须从普通正长度线段开始')
  const at = (d: number) => {
    for (let i = 1; i < points.length; i++) {
      const length = distances[i]! - distances[i - 1]!
      if (length <= 1e-12) continue
      if (d <= distances[i]! + 1e-8 || i === points.length - 1) {
        const a = points[i - 1]!,
          b = points[i]!,
          t = (d - distances[i - 1]!) / length
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          angle: Math.atan2(b.y - a.y, b.x - a.x),
        }
      }
    }
    throw new CadError('LINETYPE_GEOMETRY', '线型路径无效')
  }
  function stroke(start: number, end: number) {
    const a = at(start),
      b = at(end)
    strokes.push([
      { x: a.x, y: a.y },
      ...points.filter((_, i) => distances[i]! > start + 1e-9 && distances[i]! < end - 1e-9),
      { x: b.x, y: b.y },
    ])
  }
  const place = (p: any, position: number) => {
    if (!(p.elementTypeFlag & 6)) return
    const point = at(position),
      c = Math.cos(point.angle),
      s = Math.sin(point.angle)
    const ox = (p.offsetX || 0) * scale,
      oy = (p.offsetY || 0) * scale
    let angle = (p.rotation || 0) + (p.elementTypeFlag & 1 ? 0 : point.angle)
    if (p.elementTypeFlag & 8 && Math.cos(angle) < 0) angle += Math.PI
    placements.push({
      x: point.x + ox * c - oy * s,
      y: point.y + ox * s + oy * c,
      angle,
      element: p,
    })
  }
  let position = (total - repeats * cycle + pattern[0].elementLength * scale) / 2
  stroke(0, position)
  place(pattern[0], position)
  for (let cycleIndex = 0; cycleIndex < repeats; cycleIndex++) {
    for (let i = 1; i < pattern.length; i++) {
      const p = pattern[i],
        length = Math.abs(p.elementLength) * scale,
        end = position + length
      if (p.elementLength >= 0) stroke(position, end)
      position = end
      place(p, position)
    }
    const end = cycleIndex === repeats - 1 ? total : position + pattern[0].elementLength * scale
    stroke(position, end)
    position = end
    if (cycleIndex < repeats - 1) place(pattern[0], position)
  }
  return { strokes, placements }
}

export function installComplexLineTypes(
  renderer: any,
  db: any,
  missingShape?: (detail: any) => void,
) {
  const original = renderer.appendStrokedPoints.bind(renderer)
  const unavailableShapes = new Map<string, CadError>()
  renderer.appendStrokedPoints = (entity: any, points: Point[], style: any) => {
    const pattern = renderer.subEntityTraits.lineType.pattern
    if (!pattern?.some((p: any) => p.elementTypeFlag & 6)) return original(entity, points, style)
    const scale = db.ltscale * db.celtscale * renderer.subEntityTraits.lineTypeScale
    const walked = walkCadLineType(points, pattern, scale)
    const dashless = { ...style, dashArray: undefined }
    for (const points of walked.strokes) entity.addOp({ kind: 'stroke', points, style: dashless })
    for (const p of walked.placements) {
      const part = p.element
      const record = part.styleObjectId
        ? db.getObjectById(part.styleObjectId)
        : db.tables.textStyleTable.getAt(part.style)
      if (!record?.textStyle)
        throw new CadError('LINETYPE_STYLE', '复杂线型缺少明确的文字/形状样式')
      const textStyle = record.textStyle
      const size = (textStyle.fixedTextHeight || 1) * (part.scale ?? 1) * scale
      if (!Number.isFinite(size) || size <= 0)
        throw new CadError('LINETYPE_SCALE', '线型文字比例无效')
      let glyph: any
      if (part.elementTypeFlag & 2) {
        if (typeof part.text !== 'string' || !part.text.trim())
          throw new CadError('LINETYPE_TEXT', '复杂线型源文字缺失')
        glyph = renderer.mtext(
          {
            text: part.text,
            height: size,
            width: 0,
            position: p,
            rotation: p.angle,
            attachmentPoint: 10,
          },
          textStyle,
        )
      } else {
        const shapeKey = JSON.stringify([textStyle.font, part.shapeNumber, part.shapeName])
        const omit = (error: CadError) =>
          missingShape!({
            type: 'LINETYPE_SHAPE',
            font: textStyle.font,
            shapeNumber: part.shapeNumber,
            position: { x: p.x, y: p.y },
            code: error.code,
            reason: error.message,
            retained: 'base line pattern',
          })
        const known = unavailableShapes.get(shapeKey)
        if (known) {
          omit(known)
          continue
        }
        try {
          glyph = renderer.shape(
            {
              shapeNumber: part.shapeNumber,
              name: part.shapeName,
              size,
              position: p,
              rotation: p.angle,
            },
            textStyle,
          )
        } catch (error) {
          if (
            !missingShape ||
            !(error instanceof CadError) ||
            !['FONT_MISSING', 'SHX_SHAPE_MISSING', 'SHAPE_UNSUPPORTED'].includes(error.code)
          )
            throw error
          unavailableShapes.set(shapeKey, error)
          omit(error)
          continue
        }
      }
      glyph.forEachOp((op: any) => {
        if (op.kind === 'stroke') op.style = { ...dashless }
      })
      entity.addChild(glyph)
    }
  }
}
