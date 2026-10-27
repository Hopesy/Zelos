import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { OfficeService } from "../dist/office.js";
import { DocumentsService } from "../dist/documents.js";
import { officeInputs } from "./office-model.mjs";

test("native Office generation and round-trip extraction", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "zelos-office-test-"));
  const office = new OfficeService(),
    docs = new DocumentsService();
  const read = async (name, buffer) => {
    const path = join(dir, name);
    await writeFile(path, buffer);
    return docs.read(path, name);
  };
  try {
    await t.test(
      "DOCX contains native headings, bullets and tables with escaped user text",
      async () => {
        const bytes = await office.generate("docx", officeInputs.docx);
        assert.equal(bytes.subarray(0, 2).toString(), "PK");
        const doc = await read("plan.docx", bytes);
        assert.match(doc.content, /12800/);
        assert.match(doc.content, /设计与开发/);
        const zip = await JSZip.loadAsync(bytes);
        assert.match(
          await zip.file("word/document.xml").async("string"),
          /<w:tbl>/,
        );
        const escaped = await read(
          "escaped.docx",
          await office.generate("docx", {
            title: "<标题 & 标记>",
            sections: [{ paragraphs: ["<script>不是可执行脚本</script>"] }],
          }),
        );
        assert.match(escaped.content, /<script>不是可执行脚本<\/script>/);
      },
    );
    await t.test(
      "XLSX preserves typed values, formulas with caches and literal formula-like text",
      async () => {
        const data = structuredClone(officeInputs.xlsx);
        data.sheets[1].rows.push([
          '=HYPERLINK("https://example.invalid")',
          false,
        ]);
        const bytes = await office.generate("xlsx", data);
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(bytes);
        assert.equal(book.worksheets[0].getCell("B2").value, 8000);
        assert.deepEqual(book.worksheets[0].getCell("B4").value, {
          formula: "SUM(B2:B3)",
          result: 12800,
        });
        assert.equal(book.worksheets[1].getCell("B3").value, false);
        assert.equal(typeof book.worksheets[1].getCell("A3").value, "string");
        assert.match(
          (await read("budget.xlsx", bytes)).content,
          /缓存值 12800/,
        );
      },
    );
    await t.test(
      "PPTX includes editable slide text and notes, respecting presentation order",
      async () => {
        const bytes = await office.generate("pptx", officeInputs.pptx);
        const doc = await read("deck.pptx", bytes);
        assert.equal(doc.totalSlides, 3);
        assert.equal(
          doc.sections.filter((section) => section.label.includes("演讲备注"))
            .length,
          1,
        );
        assert.match(doc.content, /演讲备注：本次演示/);
        assert.match(doc.content, /12800/);
        const zip = await JSZip.loadAsync(bytes);
        const presentation = await zip
          .file("ppt/presentation.xml")
          .async("string");
        const ids = presentation.match(/<p:sldId\b[^>]*\/>/g);
        assert.equal(ids.length, 3);
        zip.file(
          "ppt/presentation.xml",
          presentation.replace(ids.join(""), [...ids].reverse().join("")),
        );
        const relPath = "ppt/_rels/presentation.xml.rels";
        zip.file(
          relPath,
          (await zip.file(relPath).async("string")).replace(
            "</Relationships>",
            '<Relationship Id="custom" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item1.xml"/><Relationship Id="external" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="https://example.invalid/never-read" TargetMode="External"/></Relationships>',
          ),
        );
        const reordered = await read(
          "reordered.pptx",
          await zip.generateAsync({ type: "nodebuffer" }),
        );
        assert.ok(
          reordered.content.indexOf("预算与里程碑") <
            reordered.content.indexOf("本期交付目标"),
        );
        const malicious = await JSZip.loadAsync(bytes);
        malicious.file(
          "ppt/slides/slide1.xml",
          '<!DOCTYPE a [<!ENTITY x "expanded">]><p:sld xmlns:p="x">&x;</p:sld>',
        );
        await assert.rejects(
          read(
            "entity.pptx",
            await malicious.generateAsync({ type: "nodebuffer" }),
          ),
          /XML 无效/,
        );
      },
    );
    await t.test(
      "invalid structure and oversized content fail before generating misleading artifacts",
      async () => {
        await assert.rejects(
          office.generate("xlsx", {
            title: "x",
            sheets: [{ name: "x", headers: ["a", "b"], rows: [[1]] }],
          }),
          /列数/,
        );
        await assert.rejects(
          office.generate("xlsx", {
            title: "x",
            sheets: [
              { name: "same", headers: ["a"], rows: [] },
              { name: "SAME", headers: ["a"], rows: [] },
            ],
          }),
          /不能重复/,
        );
        await assert.rejects(
          office.generate("pptx", {
            title: "x",
            slides: [{ title: "x", bullets: ["x".repeat(151)] }],
          }),
          /参数/,
        );
        await assert.rejects(
          office.generate("docx", {
            title: "x",
            sections: [{ paragraphs: ["x".repeat(180001)] }],
          }),
          /上限/,
        );
      },
    );
  } finally {
    await docs.onApplicationShutdown();
    assert.ok(
      resolve(dir).startsWith(resolve(tmpdir()) + sep + "zelos-office-test-"),
    );
    await rm(dir, { recursive: true, force: true });
  }
});
