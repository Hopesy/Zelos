import { parseArgs } from 'node:util'
import path from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { requestSchema } from '@xdtrace/recad-core'
import { runWorker } from './runner.ts'

const { values } = parseArgs({
  options: {
    input: { type: 'string' },
    output: { type: 'string' },
    request: { type: 'string' },
    resources: { type: 'string' },
    python: { type: 'string' },
  },
})
if (!values.input || !values.output || !values.request)
  throw new Error('Required: --input CAD --output NEW_DIRECTORY --request REQUEST_JSON')
const output = path.resolve(values.output)
const request = requestSchema.parse(JSON.parse(readFileSync(values.request, 'utf8')))
mkdirSync(path.dirname(output), { recursive: true })
mkdirSync(output) // Never overwrite an earlier run or a user drawing.
const controller = new AbortController()
process.once('SIGINT', () => controller.abort())
process.once('SIGTERM', () => controller.abort())
try {
  const result = await runWorker(
    {
      source: path.resolve(values.input),
      output,
      request,
      resources: values.resources ? path.resolve(values.resources) : undefined,
      python: values.python ? path.resolve(values.python) : undefined,
    },
    { signal: controller.signal },
  )
  console.log(JSON.stringify({ status: result.status, output, artifacts: result.artifacts }))
} catch (error: any) {
  console.error(JSON.stringify({ code: error.code, message: error.message, output }))
  process.exitCode = 1
}
