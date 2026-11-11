import 'reflect-metadata';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {findOffice} from '../dist/executor/office.js';
import {randomUUID} from 'node:crypto';
import ExcelJS from 'exceljs';
import {officeInputs} from './office-model.mjs';

export async function readerFixture(){
  const directory=await mkdtemp(join(tmpdir(),'zelos-reader-'));
  Object.assign(process.env,{DATA_DIR:join(directory,'data'),DATABASE_URL:'',NODE_ENV:'test',ALLOW_REGISTRATION:'true',AGENT_MODEL:'',AGENT_API_KEY:'',PUBLIC_APP_URL:'https://zelos.example.test',WEB_DIST:resolve('apps/web/dist')});
  const engine=await findOffice(process.env.ZELOS_TEST_OFFICE_ROOT);
  if(!engine)throw Error('Office reader regressions require the independent LibreOffice test runtime');
  process.env.ZELOS_OFFICE_ROOT=process.env.ZELOS_TEST_OFFICE_ROOT||dirname(dirname(engine));
  const {createApp}=await import('../dist/app.js'),{FilesService}=await import('../dist/files.js'),{OfficeService}=await import('../dist/office.js');
  const app=await createApp(true),server=app.getHttpAdapter().getInstance();await app.listen(0,'127.0.0.1');
  const register=async()=>{const response=await server.inject({method:'POST',url:'/api/auth/register',payload:{email:randomUUID()+'@reader.test',name:'Reader',password:randomUUID()}});if(response.statusCode!==201)throw Error(response.body);return {id:response.json().id,cookie:response.headers['set-cookie'].split(';')[0]};};
  const owner=await register(),other=await register(),files=app.get(FilesService),office=app.get(OfficeService),saved={};
  for(const kind of ['docx','pptx']){const bytes=await office.generate(kind,officeInputs[kind]);saved[kind]={bytes,file:await files.put(owner.id,officeInputs[kind].path,bytes)};}
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('预算明细');
  sheet.columns=[{width:16},{width:28},{width:18},{width:16},{width:22}];sheet.mergeCells('A1:E1');sheet.getCell('A1').value='项目预算 · 只读预览';sheet.getCell('A1').font={bold:true,color:{argb:'FF1E4AA8'},size:16};sheet.getRow(1).height=32;
  sheet.addRow(['编号','项目','金额','比例','日期']);
  sheet.getRow(2).eachCell(cell=>{cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF2E6AEC'}};});
  for(let n=3;n<=3000;n++){sheet.addRow([n-2,n===2800?'末尾搜索标记':'工作项 '+(n-2),n*12.5,.125,new Date(Date.UTC(2026,9,15))]);sheet.getCell(`C${n}`).numFmt='#,##0.00';sheet.getCell(`D${n}`).numFmt='0.0%';sheet.getCell(`E${n}`).numFmt='yyyy-mm-dd';}
  sheet.getCell('C3').value={formula:'25+12.5',result:37.5};sheet.getCell('C4').value={formula:'50+1'};
  const notes=book.addWorksheet('说明');notes.addRow(['事项','备注']);notes.addRow(['复制内容','包含\t制表符\n和换行']);
  const bytes=Buffer.from(await book.xlsx.writeBuffer());saved.xlsx={bytes,file:await files.put(owner.id,'项目预算.xlsx',bytes)};
  const origin=await app.getUrl();
  return {app,server,owner,other,files,saved,origin,directory,api:(path,cookie=owner.cookie)=>server.inject({url:'/api'+path,headers:cookie?{cookie}:{}}),close:async()=>{await app.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}};
}
