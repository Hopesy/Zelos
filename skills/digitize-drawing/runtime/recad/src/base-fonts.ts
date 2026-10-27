import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { CadError, resourceSchema } from './contracts.ts'
import { resourcePath, catalogFingerprint } from './resource-path.ts'
import type { FontResource } from './text/fonts.ts'

export interface ServerFonts {
  bundled?: boolean
  catalog?: string
  missingText?: 'noto-sans-sc' | 'best-effort'
}
const root = fileURLToPath(new URL('../assets/fonts/', import.meta.url))
export const baseFontManifest = path.join(root, 'manifest.json')
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

/** Only shipped bytes and administrator-selected catalogues, never OS font discovery. */
export function inspectBaseFonts(directory = root) {
  const raw = readFileSync(path.join(directory, 'sources.json'))
  const sources = JSON.parse(raw.toString('utf8'))
  for (const entry of sources.files) {
    const bytes = readFileSync(resourcePath(directory, entry.file))
    if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256)
      throw new CadError('FONT_PACK_INTEGRITY', '内置字体包校验失败：' + entry.file)
  }
  const manifest = resourceSchema.parse(
    JSON.parse(readFileSync(path.join(directory, 'manifest.json'), 'utf8')),
  )
  for (const font of manifest.fonts)
    if (!sources.files.some((entry: any) => entry.file === font.file))
      throw new CadError('FONT_PACK_INTEGRITY', '内置字体未登记来源：' + font.file)
  return {
    version: sources.version as string,
    license: sources.license as string,
    fontCount: manifest.fonts.length,
    sha256: digest(
      Buffer.from(
        [
          digest(raw),
          catalogFingerprint(path.join(directory, 'manifest.json')),
          digest(readFileSync(path.join(directory, 'substitutions.json'))),
        ].join('\n'),
      ),
    ),
  }
}

export function serverResourceFingerprint(resources: string | undefined, fonts: ServerFonts) {
  return digest(
    Buffer.from(
      JSON.stringify({
        resources: catalogFingerprint(resources),
        projectFonts: catalogFingerprint(fonts.catalog),
        baseFonts: fonts.bundled === false ? null : inspectBaseFonts(),
        missingText: fonts.missingText ?? null,
      }),
    ),
  )
}

// A font name in CAD can contain a stored Windows path. It is an identifier only.
export function fontKey(name: string) {
  return path.win32.basename(name.replace(/^__xdxref_[a-f0-9]{20}_/i, '')).toLowerCase()
}
export function fontLookupNames(names: Set<string>) {
  return new Set([...names].flatMap((name) => [name, fontKey(name)]))
}

export async function resolveServerFonts(
  fonts: Map<string, FontResource>,
  requested: Set<string>,
  options: ServerFonts,
  load: (catalog: string, names: Set<string>) => Promise<Map<string, FontResource>>,
) {
  const pack = options.bundled === false ? undefined : inspectBaseFonts()
  const rules: { from: string[]; to: string }[] = pack
    ? JSON.parse(readFileSync(path.join(root, 'substitutions.json'), 'utf8'))
    : []
  const substitutions = new Map<string, string>()
  for (const rule of rules)
    for (const from of rule.from) {
      if (substitutions.has(fontKey(from)) && substitutions.get(fontKey(from)) !== rule.to)
        throw new CadError('FONT_ALIAS', '内置字体替换规则重复：' + from)
      substitutions.set(fontKey(from), rule.to)
    }
  const names = fontLookupNames(requested)
  const project = options.catalog
    ? await load(options.catalog, names)
    : new Map<string, FontResource>()
  const targets = new Set([
    ...names,
    ...[...names]
      .map((name) => substitutions.get(name))
      .filter((n): n is string => !!n)
      .map((n) => n.toLowerCase()),
  ])
  const bundled = pack ? await load(baseFontManifest, targets) : new Map<string, FontResource>()
  const resolution: {
    requested: string
    actual: string
    source: string
    sha256: string
    substituted: boolean
  }[] = []
  for (const name of requested) {
    if (fonts.has(name)) continue
    const key = fontKey(name)
    let entry = fonts.get(key) || project.get(key) || bundled.get(key)
    let source = fonts.has(key)
      ? 'server-catalog'
      : project.has(key)
        ? 'project-fonts'
        : 'base-fonts'
    let substituted = false
    if (!entry && substitutions.has(key)) {
      entry = bundled.get(substitutions.get(key)!.toLowerCase())
      substituted = true
      source = 'base-font-substitution'
    }
    if (!entry) continue // ShxFonts retains the precise FONT_MISSING error.
    const actual = entry.canonical
    const occupied = fonts.get(entry.canonical.toLowerCase())
    if (occupied && (occupied.sha256 !== entry.sha256 || occupied.faceIndex !== entry.faceIndex))
      entry = {
        ...entry,
        displayName: actual,
        canonical: '__xdtrace_font_' + entry.sha256 + '_' + (entry.faceIndex ?? 'single'),
      }
    fonts.set(name, entry)
    // The renderer requests the actual face after alias resolution.
    if (!fonts.has(entry.canonical.toLowerCase())) fonts.set(entry.canonical.toLowerCase(), entry)
    resolution.push({
      requested: name,
      actual,
      source,
      sha256: entry.sha256,
      substituted,
    })
  }
  return {
    mode: 'server-managed',
    basePack: pack,
    projectCatalogSha256: catalogFingerprint(options.catalog),
    resolution,
    substitutions: resolution.filter((entry) => entry.substituted),
  }
}
