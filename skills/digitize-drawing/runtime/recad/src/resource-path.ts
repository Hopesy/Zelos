import { readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { CadError } from './contracts.ts'

export function resourcePath(root: string, relative: string) {
  if (path.isAbsolute(relative) || path.win32.isAbsolute(relative))
    throw new CadError('RESOURCE_PATH', '资源清单必须使用相对路径')
  const base = realpathSync(root)
  let file: string
  try {
    file = realpathSync(path.resolve(base, relative))
  } catch (error: any) {
    if (error.code === 'ENOENT')
      throw new CadError('RESOURCE_MISSING', '资源文件不存在：' + relative)
    throw error
  }
  const rel = path.relative(base, file)
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel))
    throw new CadError('RESOURCE_PATH', '资源文件超出清单所在目录')
  if (!statSync(file).isFile() || statSync(file).size > 64 * 1024 * 1024)
    throw new CadError('RESOURCE_SIZE', '资源必须是小于 64 MiB 的普通文件')
  return file
}

/** A source CAD path is an identifier, never a path opened on the host. */
export const referenceKey = (name: string) =>
  path.win32.normalize(name.replaceAll('/', '\\')).toLowerCase()
export const resourceAlias = (drawing: string | undefined, name: string) =>
  drawing
    ? '__xdxref_' + createHash('sha256').update(drawing).digest('hex').slice(0, 20) + '_' + name
    : name

export function catalogFingerprint(file?: string): string | null {
  if (!file) return null
  const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
  const bytes = readFileSync(file),
    manifest = JSON.parse(bytes.toString('utf8'))
  const names: string[] = [
    ...new Set<string>(
      [...(manifest.fonts || []), ...(manifest.images || []), ...(manifest.xrefs || [])].map(
        (e) => e.file,
      ),
    ),
  ]
  names.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
  return digest(
    digest(bytes) +
      '\n' +
      names
        .map(
          (name) =>
            name + '\0' + digest(readFileSync(resourcePath(path.dirname(file), name))) + '\n',
        )
        .join(''),
  )
}
