import { CadError } from './contracts.ts'

export interface TextColumns {
  columnType: 1 | 2
  columnCount: number
  columnAutoHeight: boolean
  columnFlowReversed: boolean
  columnWidth: number
  columnGutter: number
  columnDefinedHeight: number
  columnTotalWidth: number
  columnTotalHeight: number
  columnHeights: number[]
}

export function adaptTextColumns(entity: any, raw?: Record<string, unknown>) {
  if (!raw || !raw.columnType)
    throw new CadError('TEXT_COLUMNS_SOURCE', '分栏文字缺少完整的源排版字段')
  const count =
    Number(raw.columnCount) ||
    Math.round(
      (Number(raw.columnTotalWidth) + Number(raw.columnGutter)) /
        (Number(raw.columnWidth) + Number(raw.columnGutter)),
    )
  const columns: TextColumns = {
    columnType: Number(raw.columnType) as 1 | 2,
    columnCount: count,
    columnAutoHeight: !!raw.columnAutoHeight,
    columnFlowReversed: !!raw.columnFlowReversed,
    columnWidth: Number(raw.columnWidth),
    columnGutter: Number(raw.columnGutter),
    columnDefinedHeight: Number(raw.columnDefinedHeight) || 0,
    columnTotalWidth: Number(raw.columnTotalWidth),
    columnTotalHeight: Number(raw.columnTotalHeight) || 0,
    columnHeights: (raw.columnHeights as number[]) || [],
  }
  if (
    ![1, 2].includes(columns.columnType) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 100 ||
    ![
      columns.columnWidth,
      columns.columnGutter,
      columns.columnDefinedHeight,
      columns.columnTotalWidth,
      columns.columnTotalHeight,
      ...columns.columnHeights,
    ].every(Number.isFinite) ||
    columns.columnWidth <= 0 ||
    columns.columnGutter < 0 ||
    columns.columnDefinedHeight < 0 ||
    Math.abs(
      columns.columnTotalWidth - (count * columns.columnWidth + (count - 1) * columns.columnGutter),
    ) > 1e-6
  )
    throw new CadError('TEXT_COLUMNS_INVALID', '分栏宽度、数量或总范围无效', {
      handle: entity.objectId,
    })
  if (
    columns.columnType === 2 &&
    !columns.columnAutoHeight &&
    (columns.columnHeights.length !== count ||
      columns.columnHeights.slice(0, -1).some((h) => h <= 0))
  )
    throw new CadError('TEXT_COLUMNS_INVALID', '手动分栏必须明确各栏高度，末栏可以自动延伸')
  if ((columns.columnAutoHeight || columns.columnType === 1) && columns.columnDefinedHeight <= 0)
    throw new CadError('TEXT_COLUMNS_INVALID', '等高分栏必须具有正高度')
  entity.xdtraceColumns = columns
  // AutoCAD normalizes columned MTEXT to its top-left frame on load. The
  // column direction and insertion point, rather than a single-line attachment,
  // locate the column program. Independent fixtures include all nine input bits.
  entity.attachmentPoint = 1
  const draw = entity.subWorldDraw.bind(entity)
  entity.subWorldDraw = (renderer: any, delay: any) => {
    const mtext = renderer.mtext
    renderer.mtext = function (data: any, style: any, deferred: any) {
      return mtext.call(this, { ...data, width: columns.columnWidth, columns }, style, deferred)
    }
    try {
      return draw(renderer, delay)
    } finally {
      renderer.mtext = mtext
    }
  }
  // Retain the independently decoded column program in readback DXF records.
  // The upstream writer emits only 75..79 and loses height/flow information.
  const write = entity.dxfOutFields.bind(entity)
  entity.dxfOutFields = (filer: any) => {
    write(filer)
    filer.writeString(101, 'Embedded Object')
    filer.writeInt16(70, 1)
    filer.writeVector3d(10, entity.direction)
    filer.writePoint3d(11, entity.location)
    for (const [code, value] of [
      [40, columns.columnWidth],
      [41, columns.columnDefinedHeight],
      [42, columns.columnTotalWidth],
      [43, columns.columnTotalHeight],
      [44, columns.columnWidth],
      [45, columns.columnGutter],
    ])
      filer.writeDouble(code, value)
    for (const [code, value] of [
      [71, columns.columnType],
      [72, count],
      [73, Number(columns.columnAutoHeight)],
      [74, Number(columns.columnFlowReversed)],
    ])
      filer.writeInt16(code, value)
    for (const height of columns.columnHeights) filer.writeDouble(46, height)
    return entity
  }
}
