import {skillRuntimeTool} from './skill-runtime-tool.js';
import { executionOnly } from './execution-profile.js';
import { createHash } from "node:crypto";
import { Type } from "typebox";
import { createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createBashToolDefinition, createPowerShellToolDefinition, createGrepToolDefinition, createFindToolDefinition, createLsToolDefinition, defineTool, type ToolDefinition } from "@earendil-works/pi-coding-agent";
import { DeviceExecution, DeviceExecutionError } from "./device-execution.js";
import { FilesService } from "./files.js";
import { localDocumentTools } from "./local-document-tools.js";
import { diagnostic } from "./agent-observation.js";
import { localPreviewTools } from "./local-preview-tools.js";
import type { CommandLogs } from './command-logs.js';
import type {RuntimeShell} from './execution-identity.js';
import {browserToolDefinition} from './browser-tools.js';
import {imageViewDefinition} from './image-view-tool.js';

export function localAgentTools(devices: DeviceExecution, files: FilesService, task: any, platform: string, runId: string, emit: (type: string, data: any) => Promise<void>, halt: (reason: string) => void, vision: boolean | (()=>boolean) = false, logging?: { logs: CommandLogs; secrets: string[] },shell?:RuntimeShell,browser=false): ToolDefinition<any, any>[] {
  const visionEnabled = () => typeof vision === 'function' ? vision() : vision;
  const definitions: ToolDefinition<any, any>[] = [createReadToolDefinition("."), createWriteToolDefinition("."), createEditToolDefinition("."), createBashToolDefinition("."), createGrepToolDefinition("."), createFindToolDefinition("."), createLsToolDefinition("."), ...(platform === "win32" ? [createPowerShellToolDefinition(".")] : []),
    ...(visionEnabled() ? [{...imageViewDefinition,execute:async()=>{throw Error('图片通过本机执行器读取');}}] : []),
    ...(executionOnly() ? [] : [...localDocumentTools, ...localPreviewTools]).map(tool => ({ ...tool, execute: async () => { throw Error("工具必须通过本机执行器运行"); } })),
    ...(browser ? [{...browserToolDefinition,execute:async()=>{throw Error('浏览器通过本机执行器运行');}}] : []),
  ];
  const labels: Record<string, string> = { read: "读取本机文件", write: "写入本机文件", edit: "编辑本机文件", bash: "运行本机 Bash", powershell: "运行本机 PowerShell", grep: "搜索本机内容", find: "查找本机文件", ls: "列出本机目录" };
  const invoke = async (id: string, tool: string, args: any, signal?: AbortSignal, update?: (value: any) => void) => {
    try {
      const runtimeShell=tool==='bash'?shell:undefined;
      if (logging && ['bash', 'powershell'].includes(tool)) await logging.logs.attachLocal(task, runId, id, tool, args, logging.secrets,runtimeShell);
      return await devices.call(task.owner_id, { id: createHash("sha256").update(JSON.stringify([task.id, runId, id])).digest("hex"), taskId: task.id, runId, workspaceId: task.workspace_id, tool, args,runtimeShell }, signal, update);
    } catch (error) {
      if (error instanceof DeviceExecutionError && error.code !== "TOOL_ERROR") halt(error.message);
      throw error;
    }
  };
  return [
    ...(executionOnly() ? [] : [skillRuntimeTool((id,args,signal,update)=>invoke(id,'run_skill',args,signal,update),emit)]),
    ...definitions.map(definition => ({
      ...definition, label: labels[definition.name] || definition.label, executionMode: "sequential" as const,
      // Keep Pi schema/argument preparation/prompt metadata intact. No execute
      // closure from the local filesystem factory is invoked on the cloud host.
      execute: async (id: string, args: any, signal: AbortSignal | undefined, update: any) => {
        if (definition.name === 'view_image' && !visionEnabled()) throw Error('当前模型尚未开启视觉输入');
        const result = await invoke(id, definition.name, ["render_artifact", "inspect_preview"].includes(definition.name) ? { ...args, includeImages: typeof vision==='function'?vision():vision } : args, signal, update);
        if(definition.name==='browser'&&args.action==='screenshot'&&!(typeof vision==='function'?vision():vision)){
          result.content=result.content.filter((item:any)=>item.type!=='image');
          result.content.push({type:'text',text:'页面截图已捕获。当前模型使用文字输入，请通过 observe 获取页面结构进行检查。'});
        }
        try {
          if (result.browserPage) { await emit('workspace_browser', {version:1,taskId:task.id,runId,page:result.browserPage,reveal:result.browserReveal===true,closed:result.browserClosed===true}); delete result.browserPage; delete result.browserReveal; delete result.browserClosed; }
          if (result.preview) { await emit("workspace_preview", { ...result.preview, executionTarget: "desktop" }); delete result.preview; }
          for (const change of result.localChanges || []) {
            await emit("file_change", { id, runId, change: JSON.parse(diagnostic(change, [], 1000000).text) });
          }
        } catch {
          const message = "本机修改已完成，但变更记录保存失败；请先核对文件，不能重复写入";
          halt(message); throw new DeviceExecutionError(message, "EXECUTION_UNCERTAIN");
        }
        delete result.localChanges;
        // Review images are transient model input, never workspace deliverables.
        if (result.review) {
          await emit("artifact_review", { ...result.review, runId, executionTarget: "desktop", files: [] });
          delete result.review;
          delete result.localFiles;
        }
        if (result.localFiles) {
          try {
            const saved = [];
            for (const info of result.localFiles) { const file = await files.registerLocal(task, info); saved.push(file); await emit("artifact", file); }
            if (result.review) await emit("artifact_review", { ...result.review, runId, executionTarget: "desktop", files: saved.map(file => ({ id: file.id, name: file.name })) });
            result.content.push({ type: "text", text: JSON.stringify({ pages: saved.map(file => ({ fileId: file.id, path: file.relative_path })) }) });
            delete result.localFiles; delete result.review;
          } catch {
            const message = "本机页面图片已生成，但成果登记未完成；请核对本机文件，不要重复执行写入";
            halt(message); throw new DeviceExecutionError(message, "EXECUTION_UNCERTAIN");
          }
        }
        if (result.localFile) {
          try {
            const file = await files.registerLocal(task, result.localFile);
            await emit("artifact", file);
            await emit("artifact_present", { fileIds: [file.id], runId });
            result.content.push({ type: "text", text: `本机成果已登记，文件 ID: ${file.id}（尚未上传文件内容）。` });
            delete result.localFile;
          } catch {
            const message = "本机文件已修改，但云端成果登记未完成；请核对文件并用 publish_file 登记，不能重复写入";
            halt(message); throw new DeviceExecutionError(message, "EXECUTION_UNCERTAIN");
          }
        }
        return result;
      },
    })),
    defineTool({ name: "publish_file", label: "登记本机成果", description: "将命令生成的本机文件登记到成果侧边栏，只上传路径、大小和版本哈希。不会公开分享或上传文件内容。", executionMode: "sequential", parameters: Type.Object({ path: Type.String({ minLength: 1, maxLength: 240 }) }),
      execute: async (id, args, signal) => {
        const info = await invoke(id, "snapshot_file", args, signal);
        signal?.throwIfAborted();
        try {
          const file = await files.registerLocal(task, info);
          await emit("artifact", file); await emit("artifact_present", { fileIds: [file.id], runId });
          return { content: [{ type: "text", text: JSON.stringify({ fileId: file.id, path: info.path, hash: info.hash }) }], details: {} };
        } catch {
          const message = '本机成果登记未确认，请先核对已有成果，不能自动重复登记';
          halt(message); throw new DeviceExecutionError(message, 'EXECUTION_UNCERTAIN');
        }
      },
    }),
  ];
}
