import {mkdir,writeFile} from 'node:fs/promises';
import {projectJsonSchemas,projectDeliverySchema} from '../src/project-contracts.ts';
const root=new URL('../../../docs/design/contracts/',import.meta.url);
await mkdir(root,{recursive:true});
for(const [name,schema] of Object.entries(projectJsonSchemas()))await writeFile(new URL(`project-${name}.schema.json`,root),JSON.stringify(schema,null,2)+'\n');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const example={schemaVersion:'zelos.project-delivery.v1',projectTaskId:id(1),sourceRevision:1,executionStatus:'blocked',deliveryStatus:'incomplete',reviewStatus:'pending',recognitionAccuracyVerified:false,
 entries:[1,2,3].map(n=>({sourceId:'sha256:'+String(n).repeat(64),sha256:String(n).repeat(64),bytes:100,references:[{path:`input/drawing-${n}.pdf`}],scope:'whole-original',disposition:'process',taskId:id(n+1),executionStatus:n===3?'failed':'completed',deliveryStatus:n===3?'unverified':'verified',reviewStatus:'pending',...(n===3?{error:'Example: missing evidence'}:{delivery:{schemaVersion:'zelos.drawing-delivery.v1',sourceId:'sha256:'+String(n).repeat(64),taskId:id(n+1),executionEpoch:1,deliveryStatus:'verified',reviewStatus:'pending',recognitionAccuracyVerified:false,resultSha256:'a'.repeat(64),scope:{kind:'pdf',pageCount:3},verifierChecksum:'b'.repeat(64),files:[{id:id(n+10),path:'delivery/terminal-result.json',name:'terminal-result.json',version:1,sha256:'a'.repeat(64),bytes:80}],warnings:[],verifiedAt:'2026-10-17T00:00:00Z'}})})),
 relations:{schemaVersion:'zelos.project-relations.v1',revision:0,reviewStatus:'pending',relations:[]},version:1,digest:'c'.repeat(64),createdAt:'2026-10-17T00:00:00Z'};
projectDeliverySchema.parse(example);
await writeFile(new URL('project-delivery.valid.example.json',root),JSON.stringify(example,null,2)+'\n');
await writeFile(new URL('project-delivery.invalid.example.json',root),JSON.stringify({...example,recognitionAccuracyVerified:true},null,2)+'\n');
console.log('Exported standalone project contracts and valid/invalid examples. Example hashes are placeholders.');
