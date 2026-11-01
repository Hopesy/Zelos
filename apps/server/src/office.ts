import { Injectable, BadRequestException } from "@nestjs/common";
import { z } from "zod";
import { Type } from "typebox";
import type { Paragraph, Table } from 'docx';
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import { requireDocumentTools } from './image-profile.js';

const text = (max: number) => z.string().max(max);
const table = z.object({
  headers: z.array(text(100)).min(1).max(10),
  rows: z.array(z.array(text(1000)).max(10)).max(100),
});
const word = z.object({
  title: text(120).min(1),
  sections: z
    .array(
      z.object({
        heading: text(120).optional(),
        paragraphs: z.array(text(8000)).max(30).optional(),
        bullets: z.array(text(2000)).max(30).optional(),
        table: table.optional(),
      }),
    )
    .min(1)
    .max(30),
});
const spreadsheet = z.object({
  title: text(120).default("Zelos 工作簿"),
  sheets: z
    .array(
      z.object({
        name: text(31)
          .min(1)
          .regex(/^[^\\/*?:\[\]]+$/),
        headers: z.array(text(100)).min(1).max(30),
        rows: z
          .array(
            z
              .array(
                z.union([
                  text(2000),
                  z.number().finite(),
                  z.boolean(),
                  z.null(),
                ]),
              )
              .max(30),
          )
          .max(2000),
        totals: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(20),
});
const presentation = z.object({
  title: text(100).min(1),
  subtitle: text(180).optional(),
  slides: z
    .array(
      z.object({
        title: text(80).min(1),
        bullets: z.array(text(150).min(1)).min(1).max(5),
        notes: text(4000).optional(),
      }),
    )
    .min(1)
    .max(30),
});
export type OfficeKind = "docx" | "xlsx" | "pptx";
const field = (maxLength: number) => Type.String({ maxLength });
const strings = (length: number, maxItems: number) =>
  Type.Array(field(length), { maxItems });
const path = Type.String({ minLength: 1, maxLength: 240 });
export const officeParameters = {
  docx: Type.Object({
    path,
    title: field(120),
    sections: Type.Array(
      Type.Object({
        heading: Type.Optional(field(120)),
        paragraphs: Type.Optional(strings(8000, 30)),
        bullets: Type.Optional(strings(2000, 30)),
        table: Type.Optional(
          Type.Object({
            headers: strings(100, 10),
            rows: Type.Array(strings(1000, 10), { maxItems: 100 }),
          }),
        ),
      }),
      { minItems: 1, maxItems: 30 },
    ),
  }),
  xlsx: Type.Object({
    path,
    title: field(120),
    sheets: Type.Array(
      Type.Object({
        name: field(31),
        headers: strings(100, 30),
        rows: Type.Array(
          Type.Array(
            Type.Union([
              field(2000),
              Type.Number(),
              Type.Boolean(),
              Type.Null(),
            ]),
            { maxItems: 30 },
          ),
          { maxItems: 2000 },
        ),
        totals: Type.Optional(Type.Boolean()),
      }),
      { minItems: 1, maxItems: 20 },
    ),
  }),
  pptx: Type.Object({
    path,
    title: field(100),
    subtitle: Type.Optional(field(180)),
    slides: Type.Array(
      Type.Object({
        title: field(80),
        bullets: Type.Array(field(150), { minItems: 1, maxItems: 5 }),
        notes: Type.Optional(field(4000)),
      }),
      { minItems: 1, maxItems: 30 },
    ),
  }),
};

@Injectable()
export class OfficeService {
  async generate(kind: OfficeKind, input: unknown): Promise<Buffer> {
    requireDocumentTools();
    if (JSON.stringify(input).length > 180000)
      throw new BadRequestException("内容超过生成上限，请拆分文件");
    const schema = { docx: word, xlsx: spreadsheet, pptx: presentation }[kind];
    const parsed = schema.safeParse(input);
    if (!parsed.success)
      throw new BadRequestException(
        "文档参数不符合要求：" +
          parsed.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; ")
            .slice(0, 500),
      );
    const buffer =
      kind === "docx"
        ? await this.word(parsed.data as z.infer<typeof word>)
        : kind === "xlsx"
          ? await this.excel(parsed.data as z.infer<typeof spreadsheet>)
          : await this.slides(parsed.data as z.infer<typeof presentation>);
    if (buffer.length > 20 * 1024 * 1024)
      throw new BadRequestException("成果超过 20 MB，请减少内容");
    return buffer;
  }
  private async word(data: z.infer<typeof word>) {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, Footer, PageNumber, AlignmentType } = await importBuiltinDependency('documents','docx') as typeof import('docx');
    const children: (Paragraph | Table)[] = [
      new Paragraph({
        text: data.title,
        heading: HeadingLevel.TITLE,
        spacing: { after: 360 },
      }),
    ];
    for (const section of data.sections) {
      if (section.heading)
        children.push(
          new Paragraph({
            text: section.heading,
            heading: HeadingLevel.HEADING_1,
            keepNext: true,
            spacing: { before: 280, after: 140 },
          }),
        );
      for (const paragraph of section.paragraphs || [])
        children.push(
          new Paragraph({
            text: paragraph,
            spacing: { after: 160, line: 300 },
          }),
        );
      for (const bullet of section.bullets || [])
        children.push(
          new Paragraph({
            text: bullet,
            bullet: { level: 0 },
            spacing: { after: 100 },
          }),
        );
      if (section.table) {
        const { headers, rows } = section.table;
        if (rows.some((row) => row.length !== headers.length))
          throw new BadRequestException("Word 表格每行列数必须与表头一致");
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [headers, ...rows].map(
              (row, index) =>
                new TableRow({
                  tableHeader: index === 0,
                  children: row.map(
                    (value) =>
                      new TableCell({
                        shading: { fill: index === 0 ? "E5F4EF" : "FFFFFF" },
                        margins: {
                          top: 100,
                          bottom: 100,
                          left: 120,
                          right: 120,
                        },
                        children: [
                          new Paragraph({
                            children: [
                              new TextRun({ text: value, bold: index === 0 }),
                            ],
                          }),
                        ],
                      }),
                  ),
                }),
            ),
          }),
        );
        children.push(new Paragraph(""));
      }
    }
    const doc = new Document({
      creator: "Zelos",
      title: data.title,
      styles: {
        default: {
          document: {
            run: { font: "Microsoft YaHei", size: 22, color: "172B29" },
            paragraph: { spacing: { line: 300 } },
          },
        },
      },
      sections: [
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838 },
              margin: { top: 1100, bottom: 1100, left: 1200, right: 1200 },
            },
          },
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: "Zelos · ",
                      color: "72827E",
                      size: 18,
                    }),
                    new TextRun({
                      children: [PageNumber.CURRENT],
                      color: "72827E",
                      size: 18,
                    }),
                  ],
                }),
              ],
            }),
          },
          children,
        },
      ],
    });
    return Packer.toBuffer(doc);
  }
  private async excel(data: z.infer<typeof spreadsheet>) {
    if (
      data.sheets.reduce(
        (count, sheet) => count + sheet.rows.length * sheet.headers.length,
        0,
      ) > 20000
    )
      throw new BadRequestException("工作簿最多生成 20,000 个数据单元格");
    const names = data.sheets.map((sheet) => sheet.name.toLowerCase());
    if (
      new Set(names).size !== names.length ||
      data.sheets.some((sheet) => /^'|'$/.test(sheet.name))
    )
      throw new BadRequestException("工作表名称不能重复或以单引号开头/结尾");
    const { default: ExcelJS } = await importBuiltinDependency('documents','exceljs') as {default:typeof import('exceljs')};
    const book = new ExcelJS.Workbook();
    book.creator = "Zelos";
    book.title = data.title;
    book.calcProperties.fullCalcOnLoad = true;
    for (const input of data.sheets) {
      if (input.rows.some((row) => row.length !== input.headers.length))
        throw new BadRequestException("每行列数必须与表头一致");
      const sheet = book.addWorksheet(input.name, {
        views: [{ state: "frozen", ySplit: 1 }],
      });
      sheet.addRow(input.headers);
      sheet.addRows(input.rows);
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: input.rows.length + 1, column: input.headers.length },
      };
      sheet.getRow(1).height = 28;
      sheet.getRow(1).eachCell((cell) => {
        cell.font = {
          bold: true,
          color: { argb: "FFFFFFFF" },
          name: "Microsoft YaHei",
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF146A57" },
        };
      });
      sheet.columns.forEach((column, index) => {
        column.width = Math.min(
          45,
          Math.max(
            14,
            input.headers[index]!.length * 2 + 4,
            ...input.rows
              .slice(0, 100)
              .map((row) => String(row[index] ?? "").length * 1.4 + 2),
          ),
        );
      });
      sheet.eachRow((row, index) => {
        if (index === 1) return;
        row.eachCell((cell) => {
          cell.alignment = { vertical: "top", wrapText: true };
          cell.font = { name: "Microsoft YaHei", size: 11 };
          if (index % 2 === 0)
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: "FFF1F7F4" },
            };
          if (typeof cell.value === "number")
            cell.numFmt = Number.isInteger(cell.value) ? "#,##0" : "#,##0.00";
        });
      });
      if (input.totals && input.rows.length) {
        const row = sheet.addRow(input.headers.map(() => null));
        input.headers.forEach((_header, index) => {
          const values = input.rows.map((item) => item[index]);
          if (values.every((value) => typeof value === "number")) {
            const letter = sheet.getColumn(index + 1).letter;
            row.getCell(index + 1).value = {
              formula: `SUM(${letter}2:${letter}${input.rows.length + 1})`,
              result: (values as number[]).reduce((a, b) => a + b, 0),
            };
          } else if (index === 0) row.getCell(1).value = "合计";
        });
        row.font = { bold: true, name: "Microsoft YaHei" };
      }
    }
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  private async slides(data: z.infer<typeof presentation>) {
    const { default: pptxgen } = await importBuiltinDependency('documents','pptxgenjs') as {default:typeof import('pptxgenjs')};
    const Presentation = pptxgen as unknown as typeof pptxgen.default;
    const deck = new Presentation();
    deck.layout = "LAYOUT_WIDE";
    deck.author = "Zelos";
    deck.subject = data.title;
    deck.title = data.title;
    deck.company = "Zelos";
    deck.theme = {
      headFontFace: "Microsoft YaHei",
      bodyFontFace: "Microsoft YaHei",
    };
    const cover = deck.addSlide();
    cover.background = { color: "123F36" };
    cover.addText("ZELOS / WORKSPACE", {
      x: 0.75,
      y: 0.65,
      w: 10,
      h: 0.4,
      fontSize: 12,
      charSpacing: 3,
      color: "9FDDC8",
      margin: 0,
    });
    cover.addText(data.title, {
      x: 0.75,
      y: 2,
      w: 11.8,
      h: 2.4,
      fontSize: 34,
      bold: true,
      color: "FFFFFF",
      margin: 0,
      breakLine: false,
      fit: "shrink",
    });
    if (data.subtitle)
      cover.addText(data.subtitle, {
        x: 0.8,
        y: 5.15,
        w: 10.8,
        h: 1,
        fontSize: 18,
        color: "CDE6DE",
        margin: 0,
        fit: "shrink",
      });
    for (const [index, item] of data.slides.entries()) {
      const slide = deck.addSlide();
      slide.background = { color: "FAFCFA" };
      slide.addText(
        `${String(index + 1).padStart(2, "0")} / ${data.slides.length}`,
        {
          x: 0.75,
          y: 0.5,
          w: 2,
          h: 0.4,
          fontSize: 11,
          color: "49766A",
          margin: 0,
        },
      );
      slide.addText(item.title, {
        x: 0.75,
        y: 1.05,
        w: 11.8,
        h: 1,
        fontSize: 28,
        bold: true,
        color: "143F35",
        margin: 0,
        fit: "shrink",
      });
      item.bullets.forEach((bullet, i) => {
        slide.addText("●", {
          x: 0.8,
          y: 2.35 + i * 0.82,
          w: 0.3,
          h: 0.35,
          fontSize: 12,
          color: "178E6C",
          margin: 0,
        });
        slide.addText(bullet, {
          x: 1.2,
          y: 2.25 + i * 0.82,
          w: 11.1,
          h: 0.78,
          fontSize: 20,
          color: "273C36",
          margin: 0,
          fit: "shrink",
          valign: "middle",
          breakLine: false,
        });
      });
      slide.addText("Zelos", {
        x: 11.65,
        y: 7,
        w: 0.8,
        h: 0.24,
        fontSize: 10,
        color: "769389",
        align: "right",
        margin: 0,
      });
      if (item.notes) slide.addNotes(item.notes);
    }
    return Buffer.from(
      (await deck.write({
        outputType: "nodebuffer",
        compression: true,
      })) as Buffer,
    );
  }
}
