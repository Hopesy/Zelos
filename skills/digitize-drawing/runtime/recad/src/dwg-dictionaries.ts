/** Bootstrap dictionary handles are synthetic. Align them with the source
 * named dictionary before upstream imports dynamic metadata: otherwise source
 * NOD handle B is mistaken for the bootstrap GROUP dictionary B. */
export function alignDwgDictionaries(model: any, db: any) {
  const dictionaries = model.objects.DICTIONARY
  const roots = dictionaries.filter((d: any) => !d.ownerHandle || d.ownerHandle === '0')
  if (roots.length !== 1) return
  const root = roots[0]
  let max = 0
  const scan = (value: any) => {
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return
    if (typeof value.handle === 'string') max = Math.max(max, parseInt(value.handle, 16) || 0)
    for (const child of Object.values(value)) if (typeof child === 'object') scan(child)
  }
  scan(model)
  db.updateMaxHandle(max.toString(16).toUpperCase())
  const names: Record<string, string> = {
    group: 'ACAD_GROUP',
    layout: 'ACAD_LAYOUT',
    imageDefinition: 'ACAD_IMAGE_DICT',
    mleaderStyle: 'ACAD_MLEADERSTYLE',
    mlineStyle: 'ACAD_MLINESTYLE',
  }
  for (const dictionary of Object.values(db.objects) as any[]) db.releaseObjectHandle(dictionary)
  for (const [key, dictionary] of Object.entries(db.objects) as [string, any][]) {
    dictionary.objectId =
      key === 'dictionary' ? root.handle : root.entries[names[key]!] || db.generateHandle()
    dictionary.ownerId = key === 'dictionary' ? '0' : root.handle
    db.commitObjectHandle(dictionary)
  }
}
