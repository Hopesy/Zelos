import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const python = process.env.RECAD_PYTHON || path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
// Missing dependencies must fail, not silently skip the CAD regressions.
const probe = spawnSync(python, ['-I', '-B', '-c', 'import ezdxf, numpy, PIL, pymupdf, fontTools'], { stdio: 'inherit', windowsHide: true })
if (probe.error || probe.status !== 0) {
  console.error('Install tests/requirements.txt in recad/.venv or set RECAD_PYTHON to a prepared interpreter.', probe.error?.message || '')
  process.exit(1)
}
const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--test', '--test-concurrency=4', ...(process.argv.length > 2 ? process.argv.slice(2) : ['tests/*.test.ts'])], {
  cwd: root, stdio: 'inherit', windowsHide: true, env: { ...process.env, RECAD_PYTHON: python },
})
if (result.error) console.error(result.error)
process.exit(result.status ?? 1)
