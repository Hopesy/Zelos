import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const root = path.dirname(fileURLToPath(import.meta.url))
const destination = process.argv[2]
if (!destination) throw new Error('Usage: node rebuild.mjs NEW_OUTPUT_DIRECTORY')
const output = path.resolve(destination)
const manifest = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'))
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
for (const name of [
  'source.tar.gz',
  'attrib-tail.patch',
  'mtext-mask.patch',
  'embedded-mtext.patch',
  'eed-binding.patch',
  'constraint-group.patch',
  'application-objects.patch',
  'object-recovery.patch',
])
  if (hash(path.join(root, name)) !== manifest.files[name])
    throw new Error('Hash mismatch: ' + name)
mkdirSync(output) // Never overwrite previously built/reviewed artifacts.
const image = 'xdtrace-libredwg:0.7.15-attr1-mask1-embedded1-eed1-constraint1-app1-recovery1'
function docker(args) {
  const result = spawnSync('docker', args, { stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('Docker failed: ' + result.status)
}
docker(['build', '-t', image, root])
docker([
  'run',
  '--rm',
  '--network',
  'none',
  '--read-only',
  '--mount',
  `type=bind,source=${output},target=/output`,
  image,
])
for (const name of ['libredwg-web.js', 'libredwg-web.wasm'])
  if (hash(path.join(output, name)) !== manifest.files[name])
    throw new Error('Rebuilt bytes differ; review before changing manifest: ' + name)
console.log('Rebuilt JS/WASM SHA-256 match manifest.json')
