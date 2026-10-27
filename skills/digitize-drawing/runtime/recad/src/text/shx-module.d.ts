// The package is type:module, but its main points at a CJS .js file.
declare module '@mlightcad/shx-parser/dist/index.es.js' {
  export { ShxShape } from '@mlightcad/shx-parser/dist/shape.js'
  export { ShxFont } from '@mlightcad/shx-parser/dist/font.js'
  export { ShxShapeParser } from '@mlightcad/shx-parser/dist/shapeParser.js'
  export { Point } from '@mlightcad/shx-parser/dist/point.js'
  export {
    ShxAdvanceWidthStrategy,
    InkWidthAdvanceStrategy,
  } from '@mlightcad/shx-parser/dist/advanceWidthStrategy.js'
}
