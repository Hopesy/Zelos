import JSZip from "jszip";
import ExcelJS from "exceljs";

export async function wordFixture(
  text = "Zelos 项目计划\n本期预算 12800 元，交付日期 2026-10-15。",
) {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${text
      .split("\n")
      .map(
        (line) =>
          `<w:p><w:r><w:t>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</w:t></w:r></w:p>`,
      )
      .join("")}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
export async function spreadsheetFixture() {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("项目预算");
  sheet.addRow(["项目", "金额", "说明"]);
  sheet.addRow(["产品设计", 4800, "已确认"]);
  sheet.addRow([
    "开发实现",
    8000,
    { richText: [{ text: "两期" }, { text: "交付" }] },
  ]);
  sheet.addRow([
    "合计",
    { formula: "SUM(B2:B3)", result: 12800 },
    "公式显示缓存值",
  ]);
  sheet.addRow(["未计算公式", { formula: "B2*2" }]);
  const notes = book.addWorksheet("核对说明");
  notes.addRow(["验收条件", "预算合计 12800 元，交付日 2026-10-15。"]);
  return Buffer.from(await book.xlsx.writeBuffer());
}
export function pdfFixture(
  text = "Zelos PDF acceptance. Budget: 12800. Delivery: 2026-10-15.",
) {
  const stream = text
    ? `BT /F1 12 Tf 40 750 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`
    : "";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let body = "%PDF-1.4\n",
    offsets = [0];
  objects.forEach((value, i) => {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${value}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => String(offset).padStart(10, "0") + " 00000 n \n")
    .join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body);
}
