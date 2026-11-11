import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import PDFDocument from 'pdfkit';
import JSZip from 'jszip';
import { LocalExecutor } from '../dist/executor/local.js';
import { findOffice, runOffice } from '../dist/executor/office.js';
import { officeInputs } from './office-model.mjs';
import { wordFixture } from './document-fixtures.mjs';
const officeRoot = process.env.ZELOS_TEST_OFFICE_ROOT;
const engine = await findOffice(officeRoot);
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-render-'));
  const root = join(dir, 'files'), state = join(dir, 'state'); await mkdir(root);
  const grant = { id: randomUUID(), root, name: 'render' }, taskId = randomUUID();
  const executor = new LocalExecutor(state, [grant], async () => { assert.fail('document rendering must not become a shell tool'); }, { officeRoot });
  t.after(async () => { await executor.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const call = (tool, args) => ({ version: 1, id: randomUUID(), taskId, runId: 'render', workspaceId: grant.id, tool, args, deadline: Date.now() + 120000 });
  return { dir, root, state, executor, call };
}
async function pdf(pages) {
  const doc = new PDFDocument({ size: 'A4', autoFirstPage: false }), chunks = [];
  const ready = new Promise((resolve, reject) => { doc.on('data', chunk => chunks.push(chunk)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  for (let i = 1; i <= pages; i++) doc.addPage().fontSize(32).text('REAL PAGE ' + i, 50, 80);
  doc.end(); return ready;
}
function ok(receipt) { assert.equal(receipt.status, 'completed', receipt.error?.message); return receipt.result; }

test('PDF rendering produces real local PNGs, explicit page coverage and vision blocks without Office', async t => {
  const { root, executor, call } = await fixture(t);
  await writeFile(join(root, 'source.pdf'), await pdf(7));
  // A prior text read must not satisfy a later rendering request from its cache.
  ok(await executor.execute(call('read_file', { path: 'source.pdf' })));
  const request = call('render_artifact', { path: 'source.pdf', pages: [2, 5, 2], includeImages: true });
  const result = ok(await executor.execute(request));
  assert.equal(result.review.totalPages, 7); assert.deepEqual(result.review.renderedPages, [2, 5]);
  assert.equal(result.localFiles, undefined); assert.equal(result.content.filter(block => block.type === 'image').length, 2);
  for (const image of result.content.filter(block => block.type === 'image')) assert.equal(Buffer.from(image.data, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.deepEqual(await readdir(root), ['source.pdf']);
  assert.deepEqual((await executor.execute(request)).result, JSON.parse(JSON.stringify(result)));
  const textOnly = ok(await executor.execute(call('render_artifact', { path: 'source.pdf' })));
  assert.ok(!textOnly.content.some(block => block.type === 'image')); assert.equal(textOnly.review.visualInput, false);
  assert.match(textOnly.review.notice, /未开启视觉/);
  for (const pages of [[0], [8], [201], [1, 2, 3, 4, 5, 6]]) assert.equal((await executor.execute(call('render_artifact', { path: 'source.pdf', pages }))).status, 'failed');
  assert.equal((await executor.execute(call('render_artifact', { path: '../source.pdf' }))).status, 'failed');
});

test('real LibreOffice converts all three document families and renders actual pages', { skip: !engine, timeout: 120000 }, async t => {
  const { root, state, executor, call } = await fixture(t);
  for (const [kind, tool] of [['docx', 'create_document'], ['xlsx', 'create_spreadsheet'], ['pptx', 'create_presentation']]) {
    const args = { ...officeInputs[kind], path: 'source.' + kind }; ok(await executor.execute(call(tool, args)));
    const original = await readFile(join(root, args.path));
    const converted = ok(await executor.execute(call('convert_document', { path: args.path, format: 'pdf', outputPath: 'converted/' + kind + '.pdf' })));
    assert.equal((await readFile(join(root, converted.localFile.path))).subarray(0, 4).toString(), '%PDF');
    const result = ok(await executor.execute(call('render_artifact', { path: args.path, pages: [1], includeImages: true })));
    assert.equal(result.review.renderedPages[0], 1); assert.ok(result.review.totalPages >= 1);
    assert.deepEqual(await readFile(join(root, args.path)), original);
    const extracted = ok(await executor.execute(call('read_file', { path: converted.localFile.path })));
    assert.match(JSON.stringify(extracted), /12800/);
    if (kind === 'docx' && process.env.ZELOS_RENDER_PROOF) await writeFile(process.env.ZELOS_RENDER_PROOF, Buffer.from(result.content.find(block => block.type === 'image').data, 'base64'));
  }
  assert.deepEqual(await readdir(join(state, 'office-jobs')), []);
  assert.deepEqual(await readdir(join(state, 'document-inputs')), []);
});

test('Office conversion preserves source and validates output paths, conflicts, archive types and active resources', { skip: !engine, timeout: 60000 }, async t => {
  const { root, executor, call } = await fixture(t);
  const source = await wordFixture('预算 12800'); await writeFile(join(root, 'source.docx'), source);
  const request = outputPath => call('convert_document', { path: 'source.docx', format: 'pdf', outputPath });
  for (const outputPath of ['.zelos-input/source.pdf', '../escape.pdf', 'wrong.docx']) assert.equal((await executor.execute(request(outputPath))).status, 'failed');
  assert.equal((await executor.execute(call('convert_document', { path: 'source.docx', format: 'docx', outputPath: 'source.docx' }))).status, 'failed');
  await writeFile(join(root, 'existing.pdf'), await pdf(1));
  assert.match((await executor.execute(request('existing.pdf'))).error.message, /尚未读取/);
  ok(await executor.execute(call('read_file', { path: 'existing.pdf' })));
  await writeFile(join(root, 'existing.pdf'), await pdf(2));
  assert.match((await executor.execute(request('existing.pdf'))).error.message, /已变化/);
  ok(await executor.execute(call('read_file', { path: 'existing.pdf' }))); ok(await executor.execute(request('existing.pdf')));
  assert.equal((await executor.execute(call('convert_document', { path: 'source.docx', format: 'xlsx', outputPath: 'wrong.xlsx' }))).status, 'failed');
  const zip = await JSZip.loadAsync(source);
  zip.file('word/vbaProject.bin', 'fake macro'); await writeFile(join(root, 'macro.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
  assert.match((await executor.execute(call('render_artifact', { path: 'macro.docx' }))).error.message, /宏/);
  zip.remove('word/vbaProject.bin'); zip.file('word/_rels/document.xml.rels', '<Relationships><Relationship Type="http://example/image" TargetMode="External" Target="http://127.0.0.1/private" /></Relationships>');
  await writeFile(join(root, 'external.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
  assert.match((await executor.execute(call('render_artifact', { path: 'external.docx' }))).error.message, /外部链接/);
});

test('native process cancellation waits for the owned process tree and timeout does not affect unrelated processes', async t => {
  const controller = new AbortController();
  const started = Date.now();
  const run = runOffice(process.execPath, ['-e', 'setInterval(()=>{},1000)'], controller.signal);
  setTimeout(() => controller.abort(), 200);
  await assert.rejects(run, /已取消/); assert.ok(Date.now() - started < 10000);
  await assert.rejects(runOffice(process.execPath, ['-e', 'setInterval(()=>{},1000)'], new AbortController().signal, 200), /超时/);
});
