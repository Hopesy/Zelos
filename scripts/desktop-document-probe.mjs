// Sent to the packaged Node runtime over stdin; imports resolve from its service directory.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import PDFDocument from 'pdfkit';
import { McpRuntime } from './dist/mcp-runtime.js';

const root = process.env.ZELOS_DOCUMENT_PROBE_ROOT;
await mkdir(root, { recursive: true });
const drawing = join(root, '打包检查.dwg'), scene = join(root, 'scene.json');
await writeFile(drawing, cadFixture);
await promisify(execFile)(join(process.cwd(), 'executor-tools/cad/zelos-cad.exe'), [drawing, scene], { windowsHide: true, timeout: 15000 });
assert.ok(JSON.parse(await readFile(scene, 'utf8')).layouts.some(layout => layout.entities.length));

const pdf = new PDFDocument({ size: [200, 200] }), chunks = [];
const bytes = new Promise((resolve, reject) => { pdf.on('data', part => chunks.push(part)); pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
pdf.text('Packaged PDF proof'); pdf.end();
const path = join(root, '打包检查.pdf'); await writeFile(path, await bytes);
const runtime = new McpRuntime();
try {
  const input = { connection: { transport: 'stdio', command: 'zelos-document-mcp', args: ['pdf'], env: {} },
    cwd: root, stateDir: join(root, 'state'), cloud: false, timeoutMs: 20000, sessionKey: 'package-pdf' };
  const rendered = await runtime.request({ ...input, operation: { action: 'call', tool: 'inspect',
    args: { operation: 'render_page', sources: [{ path, pages: [1] }], include_image: true } } });
  assert.ok(!rendered.isError, JSON.stringify(rendered)); assert.ok(rendered.content.some(part => part.type === 'image'));
  const cadInput = { ...input, connection: { ...input.connection, args: ['cad'] }, sessionKey: 'package-cad' };
  const cad = await runtime.request({ ...cadInput, operation: { action: 'call', tool: 'dwg.open_file',
    args: { rootUri: pathToFileURL(root).href, relativePath: '打包检查.dwg' } } });
  assert.ok(!cad.isError, JSON.stringify(cad));
  const view = await runtime.request({ ...cadInput, operation: { action: 'call', tool: 'dwg.render_view',
    args: { documentId: cad.structuredContent.documentId, target: { kind: 'model' }, format: 'png', width: 600, height: 400, background: 'white' } } });
  assert.ok(!view.isError, JSON.stringify(view)); assert.ok(view.content.some(part => part.type === 'image'));
  console.log('packaged-documents-passed');
} finally { await runtime.close(); }
