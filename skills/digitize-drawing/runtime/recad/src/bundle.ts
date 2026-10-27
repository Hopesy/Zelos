import { z } from 'zod'
import { createHash } from 'node:crypto'
import { CadError } from './contracts.ts'
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
import { resourceSchema, requestSchema } from './contracts.ts'
import { validateXrefManifest } from './resource-manifest.ts'

const payloadSchema = z
  .object({
    file: z.string().min(1).max(200),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    content: z.string().max(90 * 1024 * 1024),
  })
  .strict()
const bundleSchema = z
  .object({
    format: z.literal('XDTrace.RecadBundle'),
    version: z.literal(1),
    request: requestSchema,
    source: payloadSchema,
    resources: resourceSchema.optional(),
    files: z.array(payloadSchema).max(512),
  })
  .strict()

export type ResourceBundle = {
  manifest: z.infer<typeof resourceSchema>
  files: Map<string, Buffer>
}

export function decodeBundle(raw: unknown) {
  const bundle = bundleSchema.parse(raw)
  if (bundle.resources) validateXrefManifest(bundle.resources)
  let total = 0
  const decode = (record: z.infer<typeof payloadSchema>) => {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(record.file) ||
      record.file
        .split('/')
        .some(
          (p) =>
            !p ||
            p === '.' ||
            p === '..' ||
            p.endsWith('.') ||
            /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
        )
    )
      throw new CadError('RESOURCE_PATH', '资源包必须使用安全的相对路径')
    const bytes = Buffer.from(record.content, 'base64')
    total += bytes.length
    if (!bytes.length || bytes.length > 64 * 1024 * 1024 || total > 156 * 1024 * 1024)
      throw new CadError('RESOURCE_SIZE', '资源包超过大小限制')
    if (bytes.toString('base64') !== record.content || sha256(bytes) !== record.sha256)
      throw new CadError('RESOURCE_HASH', '资源编码或哈希不符：' + record.file)
    return bytes
  }
  const bytes = decode(bundle.source)
  if (bundle.source.file.includes('/')) throw new CadError('INPUT_NAME', 'CAD 文件名不能包含目录')
  const files = new Map<string, Buffer>()
  for (const entry of bundle.files) {
    if (files.has(entry.file.toLowerCase())) throw new CadError('RESOURCE_ALIAS', '资源文件名重复')
    files.set(entry.file.toLowerCase(), decode(entry))
  }
  const references = new Set(
    [
      ...(bundle.resources?.fonts ?? []),
      ...(bundle.resources?.images ?? []),
      ...(bundle.resources?.xrefs ?? []),
    ].map((entry) => entry.file),
  )
  // Require an exact portable manifest; there is no filesystem or network fallback.
  if (
    references.size !== files.size ||
    [...references].some((file) => !files.has(file) || file !== file.toLowerCase())
  )
    throw new CadError('RESOURCE_MANIFEST', '资源清单必须与随附文件完全对应，文件路径使用小写')
  return {
    fileName: bundle.source.file,
    bytes,
    request: bundle.request,
    resources: bundle.resources
      ? ({ manifest: bundle.resources, files } satisfies ResourceBundle)
      : undefined,
  }
}
