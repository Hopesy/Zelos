import type ExcelJS from 'exceljs';
import {importBuiltinDependency} from './builtin-capabilities.mjs';
import { requireDocumentTools } from './image-profile.js';
import { z } from 'zod';
import { inspectOffice } from './executor/office-inspect.mjs';

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const workbookSchema = z.object({
  sheets: z.array(z.object({
    name: z.string().max(255), hidden: z.boolean(), rows: z.number().int().min(1).max(10000),
    columns: z.array(z.number().min(40).max(400)).min(1).max(200),
    heights: z.array(z.object({ row: z.number().int().min(1).max(10000), height: z.number().min(24).max(120) })).max(10000),
    merges: z.array(z.object({ top:z.number().int().min(1).max(10000), bottom:z.number().int().min(1).max(10000), left:z.number().int().min(1).max(200), right:z.number().int().min(1).max(200) })).max(2000),
    cells: z.array(z.object({ row:z.number().int().min(1).max(10000), col:z.number().int().min(1).max(200), text:z.string().max(8000), formula:z.string().max(8000).optional(), missingResult:z.boolean().optional(), bold:z.boolean().optional(), color:color.optional(), background:color.optional(), align:z.enum(['left','center','right']).optional() })).max(100000),
  })).min(1).max(30),
  truncated:z.boolean(), notes:z.array(z.string().max(500)).max(8),
});
export type OfficeWorkbook = z.infer<typeof workbookSchema>;
const rgb = (value?: Partial<ExcelJS.Color>) => value?.argb && /^[0-9a-f]{8}$/i.test(value.argb) ? '#' + value.argb.slice(2) : undefined;

/** Bounded, read-only extraction. Formula results come from the saved workbook. */
export async function readOfficeWorkbook(path: string): Promise<OfficeWorkbook> {
  requireDocumentTools();
  const [{ default: ExcelJS }, { default: SSF }] = await Promise.all([importBuiltinDependency('documents','exceljs') as Promise<{default:typeof import('exceljs')}>, importBuiltinDependency('documents','ssf')]);
  await inspectOffice(path, 'xlsx');
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path, { ignoreNodes:['drawing','picture','extLst'] });
  const result:OfficeWorkbook={sheets:[],truncated:book.worksheets.length>30,notes:[]};
  let count=0, characters=0, missing=false, richContent=false;
  for(const sheet of book.worksheets.slice(0,30)) {
    const rows=Math.max(1,Math.min(sheet.rowCount,10000)), cols=Math.max(1,Math.min(sheet.columnCount,200));
    if(sheet.rowCount>10000||sheet.columnCount>200)result.truncated=true;
    const output:OfficeWorkbook['sheets'][number]={name:sheet.name,hidden:sheet.state!=='visible',rows,columns:Array.from({length:cols},(_,i)=>Math.max(40,Math.min(400,Math.round((sheet.getColumn(i+1).width||12)*7+12)))),heights:[],merges:[],cells:[]};
    for(const range of sheet.model.merges||[]) {
      if(output.merges.length>=2000){result.truncated=true;break;}
      const match=/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range);if(!match)continue;
      const column=(letters:string)=>[...letters].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
      const top=Number(match[2]),bottom=Math.min(rows,Number(match[4])),left=column(match[1]!),right=Math.min(cols,column(match[3]!));
      if(top<=bottom&&left<=right)output.merges.push({top,bottom,left,right});
    }
    sheet.eachRow(row=>{
      if(row.number>rows)return;
      if(row.height)output.heights.push({row:row.number,height:Math.max(24,Math.min(120,row.height*4/3))});
      row.eachCell((cell,column)=>{
        if(column>cols||cell.isMerged&&cell.master.address!==cell.address)return;
        if(count>=100000||characters>=1_000_000){result.truncated=true;return;}
        let value=cell.value,formula:string|undefined,missingResult=false;
        if(value&&typeof value==='object'&&('formula' in value||'sharedFormula' in value)) {
          formula=cell.formula;missingResult=value.result===undefined;value=value.result??null;missing ||= missingResult;
        }
        let text=cell.text;
        if(missingResult)text='—';
        else if(typeof value==='number'||value instanceof Date) {
          try { text=SSF.format(cell.numFmt || (value instanceof Date?'yyyy-mm-dd':'General'),value,{date1904:!!book.properties.date1904}); }
          catch { text=value instanceof Date?value.toISOString().slice(0,10):String(value); }
        } else if(typeof value==='boolean')text=value?'TRUE':'FALSE';
        else if(value&&typeof value==='object'&&'error' in value)text=String(value.error);
        if(text.length>8000||formula&&formula.length>8000)result.truncated=true;
        text=text.slice(0,8000);formula=formula?.slice(0,8000);characters+=text.length+(formula?.length||0);count++;
        const fill=cell.fill;
        output.cells.push({row:row.number,col:column,text,...(formula?{formula,missingResult}:{}),bold:cell.font?.bold,color:rgb(cell.font?.color),background:fill?.type==='pattern'&&fill.pattern==='solid'?rgb(fill.fgColor):undefined,align:['left','center','right'].includes(cell.alignment?.horizontal||'')?cell.alignment.horizontal as 'left'|'center'|'right':typeof value==='number'?'right':undefined});
      });
    });
    richContent ||= sheet.getImages().length>0;
    result.sheets.push(output);
  }
  if(!result.sheets.length)throw Error('工作簿没有可预览的工作表');
  if(missing)result.notes.push('部分公式没有保存计算结果，显示为 —；可选择单元格查看公式。');
  if(result.truncated)result.notes.push('预览内容已截断：最多 30 个工作表、每表 10,000 行和 200 列、共 100,000 个单元格及约 100 万字符；可下载原文件查看完整内容。');
  result.notes.push(richContent?'表格视图未显示图片或图表，可切换打印预览查看。':'复杂图表及打印排版可在打印预览中查看。');
  if(Buffer.byteLength(JSON.stringify(result))>12*1024*1024)throw Error('表格预览内容过大，请使用打印预览或下载原文件');
  return workbookSchema.parse(result);
}
