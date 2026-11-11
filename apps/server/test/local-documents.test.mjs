import 'reflect-metadata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { createCanvas } from '@napi-rs/canvas';
import PDFDocument from 'pdfkit';
import { LocalExecutor } from '../dist/executor/local.js';
import { officeInputs } from './office-model.mjs';
import { wordFixture, pdfFixture } from './document-fixtures.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'zelos-local-docs-'));
  const root = join(dir, 'files'), state = join(dir, 'executor'); await mkdir(root);
  const grant = { id: randomUUID(), root, name: 'documents' }, taskId = randomUUID();
  const executor = new LocalExecutor(state, [grant], async () => false);
  t.after(async () => { await executor.close(); await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const call = (tool, args) => ({ version: 1, id: randomUUID(), taskId, runId: 'documents', workspaceId: grant.id, tool, args, deadline: Date.now() + 30000 });
  return { dir, root, state, grant, executor, call };
}
function text(receipt) {
  assert.equal(receipt.error, undefined, receipt.error?.message);
  return receipt.result.content[0].text;
}
const value = receipt => JSON.parse(text(receipt));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('local Office generation, extraction and PDF creation use actual binary documents', { timeout: 60000 }, async t => {
  const { root, state, executor, call } = await fixture(t);
  for (const [kind, tool] of [['docx', 'create_document'], ['xlsx', 'create_spreadsheet'], ['pptx', 'create_presentation']]) {
    const args = { ...officeInputs[kind], path: 'output/' + officeInputs[kind].path };
    const request = call(tool, args), generated = await executor.execute(request);
    text(generated);
    const binary = await readFile(join(root, args.path));
    assert.equal(binary.subarray(0, 2).toString(), 'PK');
    assert.equal(generated.result.localFile.hash, hash(binary));
    const replay = await executor.execute(request);
    assert.deepEqual(replay, JSON.parse(JSON.stringify(generated)));
    assert.equal(hash(await readFile(join(root, args.path))), hash(binary));
    const read = value(await executor.execute(call('read_file', { path: args.path, offset: 0, length: 16000 })));
    assert.match(read.content, /12800/);
    if (kind === 'xlsx') assert.match(read.warnings.join(), /不会重新计算/);
    if (kind === 'pptx') { assert.equal(read.totalSlides, 3); assert.ok(read.sections.length); }
    const search = value(await executor.execute(call('search_file', { path: args.path, query: '12800' })));
    assert.ok(search.totalMatches > 0);
    const nearby = value(await executor.execute(call('read_file', { path: args.path, offset: search.matches[0].offset, length: 5 })));
    assert.equal(nearby.content, '12800'); assert.equal(nearby.offsetUnit, 'utf16');
  }
  if (process.platform === 'win32') {
    const generated = await executor.execute(call('create_pdf', { path: '报告.pdf', title: '本机报告', content: '预算合计 12800 元。' }));
    text(generated);
    assert.equal((await readFile(join(root, '报告.pdf'))).subarray(0, 4).toString(), '%PDF');
    const read = value(await executor.execute(call('read_file', { path: '报告.pdf' })));
    assert.match(read.content, /12800/); assert.equal(read.totalPages, 1); assert.equal(read.sections[0].label, '第 1 页');
  }
  assert.deepEqual(await readdir(join(state, 'document-inputs')), []);
});

test('local document reads page by characters, preserve warnings and invalidate cached revisions', async t => {
  const { root, executor, call } = await fixture(t);
  await writeFile(join(root, 'large.docx'), await wordFixture('开始😀' + '文字'.repeat(16000)));
  const first = value(await executor.execute(call('read_file', { path: 'large.docx', length: 123 })));
  assert.equal(first.content.length, 123); assert.equal(first.nextOffset, 123);
  const second = value(await executor.execute(call('read_file', { path: 'large.docx', offset: first.nextOffset, length: 123 })));
  const combined = value(await executor.execute(call('read_file', { path: 'large.docx', length: 246 })));
  assert.equal(first.content + second.content, combined.content);
  assert.equal(value(await executor.execute(call('search_file', { path: 'large.docx', query: '.*' }))).totalMatches, 0);
  await writeFile(join(root, 'large.docx'), await wordFixture('外部编辑后的新版本'));
  assert.match(value(await executor.execute(call('read_file', { path: 'large.docx' }))).content, /外部编辑后的新版本/);
  await writeFile(join(root, 'scan.pdf'), pdfFixture(''));
  assert.match(value(await executor.execute(call('read_file', { path: 'scan.pdf' }))).warnings.join(), /OCR/);
  assert.match((await executor.execute(call('read_file', { path: 'large.docx', offset: -1 }))).error.message, /schema/);
});

test('Office outputs respect version conflicts, readonly inputs, invalid content and directory grants', async t => {
  const { dir, root, executor, call } = await fixture(t);
  const args = { ...officeInputs.docx, path: 'existing.docx' };
  await writeFile(join(root, args.path), await wordFixture('original'));
  assert.match((await executor.execute(call('create_document', args))).error.message, /尚未读取/);
  await executor.execute(call('read_file', { path: args.path }));
  const changed = await wordFixture('changed by user'); await writeFile(join(root, args.path), changed);
  assert.match((await executor.execute(call('create_document', args))).error.message, /其他程序修改/);
  assert.equal(hash(await readFile(join(root, args.path))), hash(changed));
  text(await executor.execute(call('read_file', { path: args.path })));
  text(await executor.execute(call('create_document', args)));
  assert.match((await executor.execute(call('create_document', { ...args, path: '.ZELOS-INPUT/output.docx' }))).error.message, /只读/);
  assert.match((await executor.execute(call('create_document', { ...args, path: '../escape.docx' }))).error.message, /超出/);
  await mkdir(join(dir, 'outside')); await symlink(join(dir, 'outside'), join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.match((await executor.execute(call('create_document', { ...args, path: 'link/escape.docx' }))).error.message, /链接|联接/);
  assert.ok((await executor.execute(call('create_document', { ...args, path: 'fake.txt' }))).error);
  const bad = await executor.execute(call('create_spreadsheet', { path: 'bad.xlsx', title: 'bad', sheets: [{ name: 'x', headers: ['a', 'b'], rows: [[1]] }] }));
  assert.match(bad.error.message, /列数/); await assert.rejects(readFile(join(root, 'bad.xlsx')), { code: 'ENOENT' });
  await writeFile(join(root, 'oversized.pdf'), Buffer.alloc(20 * 1024 * 1024 + 1));
  assert.match((await executor.execute(call('read_file', { path: 'oversized.pdf' }))).error.message, /20 MiB/);
});

test('cancelling a running document worker leaves no output and releases the queue and private snapshot', async t => {
  const { root, state, executor, call } = await fixture(t);
  const create = call('create_document', { ...officeInputs.docx, path: 'cancelled.docx' });
  const cancelled = await executor.execute(create, () => setTimeout(() => executor.cancel(create.id), 20));
  assert.equal(cancelled.error?.code, 'EXECUTION_UNCERTAIN');
  await assert.rejects(readFile(join(root, 'cancelled.docx')), { code: 'ENOENT' });
  await writeFile(join(root, 'read.docx'), await wordFixture('cancel read'));
  const read = call('read_file', { path: 'read.docx' });
  assert.equal((await executor.execute(read, () => setTimeout(() => executor.cancel(read.id), 20))).error?.code, 'EXECUTION_UNCERTAIN');
  // Admission can observe cancellation before creating the private input area.
  assert.deepEqual(await readdir(join(state, 'document-inputs')).catch(error=>{if(error.code==='ENOENT')return [];throw error;}), []);
  text(await executor.execute(call('read_file', { path: 'read.docx' })));
});

test('offline local OCR returns real recognized text, cached pagination and source page boundaries', { timeout: 60000 }, async t => {
  const { root, executor, call } = await fixture(t);
  const canvas = createCanvas(900, 180), context = canvas.getContext('2d');
  context.fillStyle = '#fff'; context.fillRect(0, 0, 900, 180); context.fillStyle = '#000'; context.font = 'bold 64px Arial'; context.fillText('LOCAL BUDGET 12800', 20, 110);
  await writeFile(join(root, 'scan.png'), canvas.toBuffer('image/png'));
  const first = value(await executor.execute(call('ocr_file', { path: 'scan.png', language: 'eng', length: 10 })));
  assert.equal(first.nextOffset, 10);
  const all = value(await executor.execute(call('ocr_file', { path: 'scan.png', language: 'eng' })));
  assert.match(all.content, /12800/); assert.match(all.warnings.join(), /误识别/); assert.equal(all.sections[0].label, '第 1 页');
  const second = value(await executor.execute(call('ocr_file', { path: 'scan.png', language: 'eng', offset: first.nextOffset })));
  assert.equal(first.content + second.content, all.content);
  const chunks = [], pdf = new PDFDocument({ size: [160, 80], margin: 5 });
  const binary = new Promise(resolve => { pdf.on('data', chunk => chunks.push(chunk)); pdf.on('end', () => resolve(Buffer.concat(chunks))); });
  for (let n = 1; n <= 11; n++) { if (n > 1) pdf.addPage(); pdf.fontSize(16).text('Page ' + n); }
  pdf.end(); await writeFile(join(root, 'eleven.pdf'), await binary);
  const clipped = value(await executor.execute(call('ocr_file', { path: 'eleven.pdf', language: 'eng' })));
  assert.equal(clipped.totalPages, 11); assert.equal(clipped.truncated, true); assert.equal(clipped.sections.length, 10);
  assert.match(clipped.warnings.join(), /前 10 页/);
});
