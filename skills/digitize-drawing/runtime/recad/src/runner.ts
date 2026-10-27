import { spawn, execFile } from 'node:child_process'
import { readFileSync, appendFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { CadError, writeJson, type CadRequest } from '@xdtrace/recad-core'
import type { ServerFonts } from './base-fonts.ts'
import { runtimePython } from './runtime-paths.ts'

export interface WorkerOptions {
  source: string
  output: string
  request: CadRequest
  resources?: string
  python?: string
  serverFonts?: ServerFonts
  recovery?: 'strict' | 'best-effort'
}
export async function runWorker(
  options: WorkerOptions,
  controls: {
    timeoutMs?: number
    signal?: AbortSignal
  } = {},
) {
  if (controls.signal?.aborted) throw new CadError('CANCELLED', '任务已取消')
  options = {
    ...options,
    source: path.resolve(options.source),
    output: path.resolve(options.output),
    resources: options.resources ? path.resolve(options.resources) : undefined,
    python: options.python || runtimePython(),
  }
  const requestFile = path.join(options.output, 'request.json')
  writeJson(requestFile, options)
  const entry = fileURLToPath(new URL('./worker.ts', import.meta.url))
  const child = spawn(
    process.execPath,
    ['--max-old-space-size=768', '--import', import.meta.resolve('tsx'), entry, requestFile],
    {
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let logBytes = 0,
    reason: CadError | undefined,
    stopping: Promise<void> | undefined
  const stop = (error: CadError) => {
    if (stopping) return
    reason = error
    stopping = (async () => {
      if (!child.pid || child.exitCode !== null) return
      if (process.platform === 'win32') {
        await promisify(execFile)('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
        }).catch(() => {
          child.kill('SIGKILL')
        })
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }
    })()
  }
  const onAbort = () => stop(new CadError('CANCELLED', '任务已取消'))
  controls.signal?.addEventListener('abort', onAbort, { once: true })
  if (controls.signal?.aborted) onAbort()
  const timer = setTimeout(
    () => stop(new CadError('TIMEOUT', 'CAD 处理超过时间限制')),
    controls.timeoutMs ?? 300_000,
  )
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (bytes: Buffer) => {
      if (logBytes >= 1024 * 1024) return
      const chunk = bytes.subarray(0, 1024 * 1024 - logBytes)
      appendFileSync(path.join(options.output, 'worker.log'), chunk)
      logBytes += chunk.length
    })
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    if (stopping) await stopping
    if (reason) throw reason
    let result: any
    try {
      result = JSON.parse(readFileSync(path.join(options.output, 'result.json'), 'utf8'))
    } catch {
      throw new CadError('WORKER_FAILED', '工作进程没有返回有效报告')
    }
    if (code !== 0 || !['inspected', 'rendered', 'readback'].includes(result.status))
      throw new CadError(
        result.error?.code || 'WORKER_FAILED',
        result.error?.message || 'CAD 处理失败',
        result.error?.detail,
      )
    return result
  } finally {
    clearTimeout(timer)
    controls.signal?.removeEventListener('abort', onAbort)
  }
}
