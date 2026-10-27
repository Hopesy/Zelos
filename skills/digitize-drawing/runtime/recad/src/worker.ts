import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { runCad, writeJson, hashFile, CadError } from '@xdtrace/recad-core'

// Only workers are disconnected; HTTP control remains in the parent service.
globalThis.fetch = async () => {
  throw new CadError('NETWORK_DISABLED', 'CAD 工作进程禁止网络资源加载')
}
const options = JSON.parse(readFileSync(process.argv[2]!, 'utf8'))
const output = options.output as string
try {
  if (options.request.operation === 'render' && !options.python)
    throw new CadError('PRINT_RUNTIME', '打印输出需要配置 RECAD_PYTHON 进行 PDF 核对及图片处理')
  const report = await runCad(options)
  async function pythonScript(name: string, args: string[]) {
    const script = fileURLToPath(new URL('../scripts/' + name, import.meta.url))
    await new Promise<void>((resolve, reject) => {
      const child = spawn(options.python, ['-I', '-B', '-X', 'utf8', script, output, ...args], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let error = ''
      child.stdout.on('data', (bytes) => process.stdout.write(bytes))
      child.stderr.on('data', (bytes) => {
        error = (error + bytes).slice(-12000)
      })
      child.on('error', reject)
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new CadError('PRINT_OUTPUT_FAILED', error)),
      )
    })
  }
  if (options.request.operation === 'render') {
    await pythonScript('finish_pdf.py', [])
    report.pdfValidation = JSON.parse(
      readFileSync(path.join(output, 'plot-validation.json'), 'utf8'),
    )
    if (report.pdfValidation.printPlanSha256 !== report.printPlanSha256)
      throw new CadError('PRINT_PLAN_CHANGED', '打印计划在处理期间发生变化')
    const file = path.join(output, 'drawing.pdf')
    Object.assign(
      report.artifacts.find((a: any) => a.name === 'drawing.pdf'),
      {
        sha256: hashFile(file),
        bytes: statSync(file).size,
      },
    )
  }
  if (options.request.operation === 'render' && report.print.png) {
    await pythonScript('rasterize.py', [
      String(report.print.dpi),
      String(report.print.paperWidthMm),
      String(report.print.paperHeightMm),
    ])
    const raster = JSON.parse(readFileSync(path.join(output, 'raster.json'), 'utf8'))
    report.image = raster.image
    report.artifacts.push(raster.artifact)
  }
  if (hashFile(options.source) !== report.sourceSha256)
    throw new CadError('SOURCE_CHANGED', '输出期间输入文件发生变化')
  if (
    report.printPlanSha256 &&
    hashFile(path.join(output, 'print-plan.json')) !== report.printPlanSha256
  )
    throw new CadError('PRINT_PLAN_CHANGED', '输出期间打印计划发生变化')
  writeJson(path.join(output, 'result.json'), report)
} catch (error: any) {
  console.error(error.stack || String(error))
  writeJson(path.join(output, 'result.json'), {
    format: 'XDTrace.RecadResult',
    version: 1,
    status: 'failed',
    error: { code: error.code || 'CAD_FAILED', message: error.message, detail: error.detail },
    artifacts: [],
  })
  process.exitCode = 1
}
