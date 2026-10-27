import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CadError, resourceSchema } from './contracts.ts'
import { referenceKey } from './resource-path.ts'
type Manifest = ReturnType<typeof resourceSchema.parse>

export function loadResourceManifest(file?: string) {
  const bytes = file ? readFileSync(file) : Buffer.from('{}')
  if (bytes.length > 1024 * 1024) throw new CadError('RESOURCE_SIZE', '资源清单过大')
  return resourceSchema.parse(JSON.parse(bytes.toString('utf8')))
}

export function validateXrefManifest(manifest: Manifest) {
  const files = new Set(manifest.xrefs.map((e) => e.file))
  const aliases = new Set<string>()
  for (const entry of manifest.xrefs) {
    const id = (entry.parent || '') + '\0' + referenceKey(entry.sourceName)
    if (aliases.has(id))
      throw new CadError('XREF_ALIAS', '同一图纸的外部参照路径重复：' + entry.sourceName)
    aliases.add(id)
    if (entry.parent && !files.has(entry.parent))
      throw new CadError('XREF_PARENT', '外部参照的 parent 未在资源包中定义：' + entry.parent)
    if (!['.dwg', '.dxf'].includes(path.extname(entry.file).toLowerCase()))
      throw new CadError('XREF_FORMAT', '外部参照资源必须为 DWG/DXF')
  }
  for (const entry of [...manifest.fonts, ...manifest.images])
    if (entry.drawing && !files.has(entry.drawing))
      throw new CadError('RESOURCE_DRAWING', '资源的 drawing 未在外部参照中定义：' + entry.drawing)
}
