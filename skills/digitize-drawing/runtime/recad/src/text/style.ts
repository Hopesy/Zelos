export interface AcPdfRgb {
  r: number
  g: number
  b: number
}
export function rgbFromPacked(rgb: number): AcPdfRgb {
  return { r: ((rgb >> 16) & 255) / 255, g: ((rgb >> 8) & 255) / 255, b: (rgb & 255) / 255 }
}
