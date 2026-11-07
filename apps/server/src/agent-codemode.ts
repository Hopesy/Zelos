import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import { parseCodemodeSource } from '@earendil-works/pi-codemode/source';
import { lstat, readFile, unlink } from './guarded-fs.mjs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';

/** Keep Pi's sandbox and script store; adapt wall-clock options and output files
 * to a host where approvals can wait indefinitely and tools run remotely. */
export function codemodePresentation(tool: ToolDefinition): ToolDefinition {
  const help=(text:string)=>text.replace(/Read [^\n]+?codemode\.md first\./g,'Call read_harness_docs with {"topic":"codemode"} first.');
  return { ...tool, description:help(tool.description), prepareLoadout: tool.prepareLoadout ? loadout => {
    const value = tool.prepareLoadout!(loadout);
    if (!value?.descriptions?.codemode) return value;
    return { ...value, descriptions: { ...value.descriptions, codemode: help(value.descriptions.codemode).replace(', "timeout_ms": 60000', '')
      + '\nInside codemode, discover tools with await searchTools(query), inspect arguments with await describeTool(name), then call tools[name](args). Example: text(await searchTools("PDF inspect")); tool_search is a standalone model tool and is absent from tools. Complete discovery before starting execution; use Promise.allSettled for independent calls and inspect every result. Await every intended call, since script failure cancels pending calls. Never repeat completed effects after a script failure.'
      + '\nImage tools: read returns an image block for an image file (a string for text); view_image returns an image block. Forward pixels with image(await tools.read({path:"picture.png"})) or image(await tools.view_image({path:"picture.png"})). MCP results use content: forward each image part with image(part). Use text only for text/metadata; serializing image blocks produces base64 text.'
      + '\nFor a detail crop, view_image accepts region:{x,y,width,height} in original decoded-image pixels, then rotate:0|90|180|270 clockwise for vertical or upside-down text. Use const v=await tools.view_image({path,region,rotate}); text(v.note); image(v); to keep source dimensions, hashes and the affine imageToSource mapping beside the pixels. Choose regions in the source frame before rotation; bounds are checked without clipping. Prefer supplied high-resolution views for sources exceeding 25 million pixels.'
      + '\nZelos keeps scripts running until completion or user cancellation; timeout_ms is ignored so approvals never expire a script.' } };
  } : undefined };
}
export function desktopCodemode(tool: ToolDefinition, saveOutput: (text: string) => Promise<string>,durableOutput?:(id:string,path:string)=>Promise<string>): ToolDefinition {
  return { ...tool,
    execute: async (id, input, signal, update, ctx) => {
      const parsed = parseCodemodeSource((input as { code: string }).code);
      const code = parsed.options.maxOutputTokens === undefined ? parsed.code
        : `// @options: ${JSON.stringify({ max_output_tokens: parsed.options.maxOutputTokens })}\n${parsed.code}`;
      const result = await tool.execute(id, { code }, signal, update, ctx);
      const path = (result.details as { fullOutputPath?: string })?.fullOutputPath;
      if (!path) return result;
      // This path comes only from the trusted SDK executor, never script input.
      if (dirname(resolve(path)) !== resolve(tmpdir()) || !/^pi-codemode-[a-f0-9]{16}\.txt$/.test(basename(path))) throw Error('脚本输出路径无效');
      let replacement: string;
      try {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink()) throw Error('脚本输出不是普通文件');
        // Save in independent pages so a large successful result does not
        // disappear merely because it exceeds one attachment's capacity.
        if(durableOutput)replacement=await durableOutput(id,path);
        else if(stat.size<=20*1024*1024)replacement=await saveOutput(await readFile(path,'utf8'));
        else {
          const {open}=await import('./guarded-fs.mjs'),handle=await open(path,'r'),decoder=new TextDecoder();const pages:string[]=[];
          try{let index=0;const buffer=Buffer.alloc(8*1024*1024);for(;;){const {bytesRead}=await handle.read(buffer);if(!bytesRead)break;pages.push(`第 ${++index} 部分：${await saveOutput(decoder.decode(buffer.subarray(0,bytesRead),{stream:true}))}`);}const tail=decoder.decode();if(tail)pages.push(await saveOutput(tail));}
          finally{await handle.close();}replacement=pages.join('\n');
        }
      } catch(error) {
        throw Object.assign(Error('脚本已经完成，但完整输出保存失败，临时输出已保留，请恢复保存，不要重复执行脚本', {cause:error}),{code:'EXECUTION_UNCERTAIN',recoveryPath:path});
      }
      await unlink(path).catch(error=>{if(error.code!=='ENOENT')throw error;});
      const { fullOutputPath: _, ...details } = result.details as Record<string, unknown>;
      return { ...result, details, content: result.content.map(part => part.type === 'text'
        ? { ...part, text: part.text.replace(`[Full output: ${path} (read with offset/limit)]`, replacement) } : part) };
    },
  };
}
