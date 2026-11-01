import { BadRequestException, Injectable } from "@nestjs/common";

import { existsSync } from "node:fs";
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import { requireDocumentTools } from './image-profile.js';
@Injectable()
export class PdfService {
  async create(title: string, content: string) {
    requireDocumentTools();
    if (!title.trim() || title.length > 150 || content.length > 100000)
      throw new BadRequestException("PDF 标题最多 150 字，正文最多 100,000 字");
    const font = [
      process.env.PDF_FONT_PATH,
      "C:/Windows/Fonts/msyh.ttc",
      "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    ].find((path) => path && existsSync(path));
    if (!font)
      throw new BadRequestException("PDF 中文字体未安装，请配置 PDF_FONT_PATH");
    const { default: PDFDocument } = await importBuiltinDependency('documents','pdfkit') as {default:typeof import('pdfkit')};
    const doc = new PDFDocument({
      size: "A4",
      margin: 54,
      info: { Title: title, Author: "Zelos" },
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    const result = new Promise<Buffer>((resolve, reject) => {
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
    });
    doc
      .font(
        font,
        process.env.PDF_FONT_NAME ||
          (font.includes("msyh") ? "MicrosoftYaHei" : "WenQuanYiZenHei"),
      )
      .fontSize(22)
      .fillColor("#145a47")
      .text(title)
      .moveDown();
    doc
      .fontSize(11)
      .fillColor("#172b29")
      .text(content, { lineGap: 5, paragraphGap: 8 });
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .fontSize(8)
        .fillColor("#75867f")
        .text(`Zelos · ${i + 1} / ${pages.count}`, 54, doc.page.height - 42, {
          lineBreak: false,
          align: "center",
          width: doc.page.width - 108,
        });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
    return result;
  }
}
