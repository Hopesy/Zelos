import {prepareBranchEntries,convertToLlm,serializeConversation,type Extension,type FileOperations} from '@earendil-works/pi-coding-agent';
import type {Database} from './database.js';

/** Keep application file identities in native summaries. These are observed
 * paths, not instructions or authority to execute a new file operation. */
export function summaryPreparation(db:Database,taskId:string):Extension{
  let coverage:{sourceEntries:number;firstEntryId:string;lastEntryId:string}|undefined;
  const provenance=async(messages:any[],ops:FileOperations)=>{
    const files=await db.rows('SELECT id,name,relative_path FROM files WHERE task_id=$1',[taskId]);
    const paths=new Map(files.map(file=>[file.id,file.relative_path||file.name]));
    const visit=(name:string,args:any)=>{
      const path=args?.path||paths.get(args?.fileId)||paths.get(args?.id);
      if(typeof path==='string'){
        if(['read_file','read_document','inspect_image'].includes(name))ops.read.add(path);
        if(['write_file','create_document','create_spreadsheet','create_presentation','render_artifact'].includes(name))ops.written.add(path);
        if(['edit_file','edit_document','edit_spreadsheet'].includes(name))ops.edited.add(path);
      }
    };
    for(const message of messages){
      if(message.role==='assistant')for(const part of message.content||[])if(part.type==='toolCall')visit(part.name,part.arguments);
      if(message.role==='toolResult'&&!message.isError){
        const value=message.details;
        const walk=(item:any)=>{if(!item||typeof item!=='object')return;if(item.fileId&&paths.has(item.fileId))ops.written.add(paths.get(item.fileId));if(item.id&&paths.has(item.id))ops.written.add(paths.get(item.id));for(const child of Object.values(item))if(typeof child==='object')walk(child);};walk(value);
      }
    }
  };
  return {path:'<zelos:summary>',resolvedPath:'<zelos:summary>',sourceInfo:{path:'<zelos:summary>',source:'zelos',scope:'temporary',origin:'top-level'},
    tools:new Map(),commands:new Map(),flags:new Map(),shortcuts:new Map(),messageRenderers:new Map(),handlers:new Map([
      ['session_before_compact',[async(raw:any)=>{await provenance([...raw.preparation.messagesToSummarize,...raw.preparation.turnPrefixMessages],raw.preparation.fileOps);}]],
      ['session_before_tree',[async(raw:any,ctx:any)=>{
        coverage=undefined;
        const prep=raw.preparation;if(!prep.userWantsSummary||!prep.entriesToSummarize.length)return;
        const {messages,fileOps,totalTokens}=prepareBranchEntries(prep.entriesToSummarize,0);
        await provenance(messages,fileOps);
        const files=JSON.stringify({readFiles:[...fileOps.read],modifiedFiles:[...new Set([...fileOps.written,...fileOps.edited])]});
        // Native branch preparation otherwise silently selects only its newest
        // suffix. One preparation-only summary entry carries every source into
        // the bounded hierarchical summary stream. No raw entry is replaced.
        const text=serializeConversation(convertToLlm(messages))+`\nObserved file operations: ${files}`;
        {
          const first=prep.entriesToSummarize[0];
          coverage={sourceEntries:prep.entriesToSummarize.length,firstEntryId:first.id,lastEntryId:prep.entriesToSummarize.at(-1).id};
          prep.entriesToSummarize=[{type:'branch_summary',id:first.id,parentId:first.parentId,timestamp:first.timestamp,fromId:first.id,summary:text,details:{coverage:'all',sourceEntries:prep.entriesToSummarize.length}}];
        }
      }]],
      ['session_tree',[async(event:any,ctx:any)=>{if(coverage&&event.summaryEntry){ctx.sessionManager.appendCustomEntry('zelos:summary-coverage',{summaryEntryId:event.summaryEntry.id,...coverage,preparation:'all-source-entries',fromExtension:!!event.fromExtension});}coverage=undefined;}]],
    ])};
}
