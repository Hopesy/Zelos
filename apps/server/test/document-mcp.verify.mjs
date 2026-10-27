// Opt-in verification against real drawings. Never writes into the sample folder.
import assert from 'node:assert/strict';
import { mkdir, readdir, copyFile, writeFile } from 'node:fs/promises';
import { join, resolve, basename } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { McpClient, StdioTransport } from '@earendil-works/pi-mcp';
import { resolveDocumentMcp } from '../src/document-mcp-command.mjs';
const source = process.argv[2]; if (!source) throw Error('Usage: node test/document-mcp.verify.mjs <sample-directory>');
const root = fileURLToPath(new URL('../../../logs/document-mcp-20261011/samples', import.meta.url)); await mkdir(root, { recursive: true });
async function walk(dir) { const files = []; for (const item of await readdir(dir, { withFileTypes: true })) { const path = join(dir, item.name); if (item.isDirectory()) files.push(...await walk(path)); else if (item.isFile()) files.push(path); } return files; }
const samples = await walk(source), pdf = samples.find(file => file.endsWith('220kV线路智能组件柜端子排图.pdf')), cad = samples.find(file => basename(file).includes('110kV东华线智能控制柜电源回路端子排图.dwg'));
assert.ok(pdf && cad, 'Expected PDF and DWG samples');
await Promise.all([copyFile(pdf, join(root, 'sample.pdf')), copyFile(cad, join(root, 'sample.dwg'))]);
const results = [], clients = [];
async function connect(kind) { const connection = resolveDocumentMcp({ command: 'zelos-document-mcp', args: [kind], env: {} }, root); const client = new McpClient({ name: 'zelos-validation', version: '1', requestTimeoutMs: 60000 }); clients.push(client); await client.connect(new StdioTransport({ ...connection, inheritEnv: true })); return client; }
async function call(client, name, args, label) {
  const start = performance.now(), result = await client.callTool(name, args); assert.ok(!result.isError, JSON.stringify(result));
  const content = [];
  for (const [index, part] of (result.content || []).entries()) {
    if (part.type === 'image') { const path = resolve(root, '..', `${label}-${index}.png`); await writeFile(path, Buffer.from(part.data, 'base64')); content.push({ type: 'image', path, bytes: Buffer.from(part.data, 'base64').length }); }
    else content.push(part);
  }
  const record = { label, ms: Math.round(performance.now() - start), ...result, content }; results.push(record); await writeFile(resolve(root, '..', label + '.json'), JSON.stringify(record, null, 2)); console.log(label, record.ms + 'ms', JSON.stringify(content).slice(0, 180));
  return result;
}
function data(result) { return result.structuredContent || JSON.parse(result.content.find(part => part.type === 'text').text); }
try {
  const [p, d] = await Promise.all([connect('pdf'), connect('cad')]);
  await call(p, 'inspect', { operation: 'inspect', sources: [{ path: join(root, 'sample.pdf') }], sample_pages: 1 }, 'pdf-info');
  await call(p, 'read', { source: join(root, 'sample.pdf'), pages: '1', max_tokens: 1500, ocr: false, images: 'none', revisions: 'accept', transcript: false, download_asr_model: false }, 'pdf-text');
  await call(p, 'search', { sources: [join(root, 'sample.pdf')], query: '端子', max_results: 5, case_sensitive: false, whole_word: false }, 'pdf-search');
  const rendered = await call(p, 'inspect', { operation: 'render_page', sources: [{ path: join(root, 'sample.pdf'), pages: [1] }], scale: 1.5, max_pixels_per_page: 6000000, include_image: true }, 'pdf-render');
  assert.ok(rendered.content.some(part => part.type === 'image'));
  await call(p, 'inspect', { operation: 'extract_regions', sources: [{ path: join(root, 'sample.pdf'), regions: [{ page: 1, bounding_box: { left: 0, bottom: 0, right: 600, top: 400 } }] }], scale: 2.5, include_image: true }, 'pdf-crop');
  const roots = data(await call(d, 'dwg.list_roots', {}, 'cad-roots'));
  const rootUri = (Array.isArray(roots) ? roots : roots.roots)?.[0]?.uri || pathToFileURL(root + '/').href;
  const opened = data(await call(d, 'dwg.open_file', { rootUri, relativePath: 'sample.dwg' }, 'cad-open'));
  const documentId = opened.documentId; assert.ok(documentId);
  await call(d, 'dwg.list_render_views', { documentId }, 'cad-views');
  const types = data(await call(d, 'dwg.list_file_types', { documentId }, 'cad-types'));
  const typeName = (types.items || types.types || []).find(item => /text/i.test(item.typeName))?.typeName;
  await call(d, 'dwg.query_objects', { documentId, ...(typeName ? { typeName } : {}), mode: 'full', limit: 8 }, 'cad-text');
  const image = await call(d, 'dwg.render_view', { documentId, target: { kind: 'model' }, format: 'png', width: 2200, height: 1600, background: 'white' }, 'cad-render');
  assert.ok(image.content.some(part => part.type === 'image'));
  await call(d, 'dwg.render_view', { documentId, target: { kind: 'model' }, region: { min: [40, 145], max: [110, 235] }, format: 'png', width: 1600, height: 2000, background: 'white' }, 'cad-crop');
  await call(d, 'dwg.close_file', { documentId }, 'cad-close');
} finally { await Promise.all(clients.map(client => client.close())); await writeFile(resolve(root, '..', 'checks.json'), JSON.stringify(results.map(({ label, ms, isError }) => ({ label, ms, isError: !!isError })), null, 2)); }
