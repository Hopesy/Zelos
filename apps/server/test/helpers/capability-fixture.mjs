import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import JSZip from 'jszip';
export const digest=value=>createHash('sha256').update(value).digest('hex');
export async function capabilityFixture(t,{body='export const version=1;',name='sample-runtime',url='',entry='entry.mjs'}={}){
  const root=await mkdtemp(join(tmpdir(),'zelos-capability-'));t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  const source=Buffer.from(body),files={[entry]:digest(source)},checksum=digest(JSON.stringify(files));
  const zip=new JSZip();zip.file(entry,source);const archive=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
  const manifest={schema:1,name,platform:process.platform,arch:process.arch,
    archive:{sha256:digest(archive),bytes:archive.length,urls:url?[url+'/archive']:[]},
    files:[{path:entry,sha256:digest(source),bytes:source.length}],sourceIndex:{checksum,files}};
  const manifestBytes=Buffer.from(JSON.stringify(manifest));
  const ref={platform:process.platform,arch:process.arch,manifest:{sha256:digest(manifestBytes),bytes:manifestBytes.length,urls:url?[url+'/manifest']:[]}};
  const file=join(root,ref.manifest.sha256+'.capability.json');await writeFile(file,manifestBytes);await writeFile(join(root,manifest.archive.sha256+'.zip'),archive);
  return {root,cache:join(root,'cache'),file,manifest,manifestBytes,archive,ref,checksum,body,async seed(){await mkdir(join(root,'cache','objects'),{recursive:true});await writeFile(join(root,'cache','objects',ref.manifest.sha256),manifestBytes);await writeFile(join(root,'cache','objects',manifest.archive.sha256),archive);}};
}
