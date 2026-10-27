import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const moduleRoot = fileURLToPath(new URL('../', import.meta.url))

/** Use only the caller's explicit runtime or this module's virtual environment. */
export function runtimePython() {
  return process.env.RECAD_PYTHON || path.join(moduleRoot, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
}
