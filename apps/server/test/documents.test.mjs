import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import JSZip from "jszip";
import {
  DocumentsService,
  documentSlice,
  searchDocument,
} from "../dist/documents.js";
import {
  wordFixture,
  spreadsheetFixture,
  pdfFixture,
} from "./document-fixtures.mjs";

test("document extraction and bounded Agent reading", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "zelos-doc-test-"));
  const service = new DocumentsService();
  async function read(name, buffer) {
    const path = join(dir, name);
    await writeFile(path, buffer);
    return service.read(path, name);
  }
  try {
    await t.test(
      "PDF preserves page references and reports pages without extractable text",
      async () => {
        const doc = await read("brief.pdf", pdfFixture());
        assert.equal(doc.format, "pdf");
        assert.equal(doc.totalPages, 1);
        assert.equal(doc.sections[0].label, "第 1 页");
        assert.match(doc.content, /Budget: 12800/);
        assert.equal(doc.truncated, false);
        const scan = await read("scan.pdf", pdfFixture(""));
        assert.match(scan.warnings.join(" "), /OCR/);
      },
    );
    await t.test(
      "DOCX extracts Chinese text and is bounded with an explicit truncation flag",
      async () => {
        const doc = await read("plan.docx", await wordFixture());
        assert.match(doc.content, /本期预算 12800 元/);
        const long = await read(
          "long.docx",
          await wordFixture("项目资料。".repeat(50000)),
        );
        assert.equal(long.truncated, true);
        assert.ok(long.content.length <= 200000);
        assert.match(long.warnings.join(" "), /内容不完整/);
      },
    );
    await t.test(
      "XLSX preserves sheets, cell addresses, rich text and cached formula values",
      async () => {
        const doc = await read("budget.xlsx", await spreadsheetFixture());
        assert.equal(doc.totalSheets, 2);
        assert.match(doc.content, /工作表：项目预算/);
        assert.match(doc.content, /B4: \[公式 SUM\(B2:B3\)；缓存值 12800\]/);
        assert.match(doc.content, /缓存值 未提供/);
        assert.match(doc.content, /两期交付/);
        assert.match(doc.content, /工作表：核对说明/);
        assert.match(doc.warnings.join(" "), /不会重新计算/);
      },
    );
    await t.test(
      "invalid binaries and oversized Office archives fail without exposing parser internals",
      async () => {
        await assert.rejects(
          read("fake.pdf", Buffer.from("not a pdf")),
          /不是有效的 PDF/,
        );
        await assert.rejects(
          read("fake.docx", Buffer.from("bad archive")),
          /文档解析失败/,
        );
        await assert.rejects(
          read("binary.txt", Buffer.from([65, 0, 66])),
          /不是 UTF-8/,
        );
        await assert.rejects(
          read("old.doc", Buffer.from("legacy")),
          /旧版 DOC\/XLS/,
        );
        const zip = new JSZip();
        zip.file("word/document.xml", "x".repeat(41 * 1024 * 1024));
        await assert.rejects(
          read(
            "expanded.docx",
            await zip.generateAsync({
              type: "nodebuffer",
              compression: "DEFLATE",
            }),
          ),
          /超过 40 MB/,
        );
        assert.equal(
          (await read("still-healthy.md", Buffer.from("# Ready"))).content,
          "# Ready",
        );
      },
    );
    await t.test(
      "literal search and offset paging return source locations without flooding model context",
      async () => {
        const doc = await read("search.pdf", pdfFixture());
        const hits = JSON.parse(searchDocument(doc, "budget", 5));
        assert.equal(hits.totalMatches, 1);
        assert.equal(hits.matches[0].section, "第 1 页");
        const part = JSON.parse(documentSlice(doc, hits.matches[0].offset, 13));
        assert.equal(part.content, "Budget: 12800");
        assert.ok(part.nextOffset > 0);
        assert.equal(JSON.parse(searchDocument(doc, ".*", 5)).totalMatches, 0);
        assert.throws(() => documentSlice(doc, -1), /offset/);
        assert.throws(() => documentSlice(doc, 0, 16001), /length/);
      },
    );
    await t.test(
      "edited files invalidate cache and aborted readers do not block other consumers",
      async () => {
        const path = join(dir, "changed.txt");
        await writeFile(path, "before");
        assert.equal(
          (await service.read(path, "changed.txt")).content,
          "before",
        );
        await writeFile(path, "after modification");
        assert.equal(
          (await service.read(path, "changed.txt")).content,
          "after modification",
        );
        const controller = new AbortController();
        const pending = service.read(
          join(dir, "plan.docx"),
          "plan.docx",
          controller.signal,
        );
        controller.abort(new Error("cancelled by test"));
        await assert.rejects(pending, /cancelled by test/);
        assert.match(
          (await service.read(join(dir, "plan.docx"), "plan.docx")).content,
          /12800/,
        );
      },
    );
  } finally {
    await service.onApplicationShutdown();
    assert.ok(
      resolve(dir).startsWith(resolve(tmpdir()) + sep + "zelos-doc-test-"),
    );
    await rm(dir, { recursive: true, force: true });
  }
});
