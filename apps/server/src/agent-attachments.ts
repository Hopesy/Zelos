import { copyFile } from './guarded-fs.mjs';
import { createHash, randomUUID } from 'node:crypto';
import type { FilesService } from './files.js';
import type { DeviceExecution } from './device-execution.js';
import { workspacePath } from './workspace.js';
import { isVisionImage, visionImage } from './vision.js';
import { executionOnly } from './execution-profile.js';

export type InputFile = { id: string; name: string; size: number };
export type PreparedInput = { text: string; images: { type: 'image'; mimeType: string; data: string }[] };
export const inputFile = (file: any): InputFile => ({ id: file.id, name: file.name, size: Number(file.size) });

export function checkAttachmentTarget(file: any, workspaceId: string | null | undefined, desktop: boolean) {
  if (!file.device_id) return;
  if (!desktop) throw Error('本机成果尚未上传，请先下载后作为附件使用，或切换到对应本机工作空间');
  if (file.execution_workspace_id !== workspaceId) throw Error('附件来自其他本机工作空间，请先另存到当前工作空间');
}

/** Initial and queued messages use the same routing and bounded image decoder.
 * Only explicitly selected images are sent; other workspace files remain paths. */
export function attachmentPreparer(files: FilesService, devices: DeviceExecution, task: any,
  root: string, desktop: boolean, vision: boolean|(()=>boolean), signal: AbortSignal, settings?:()=>{autoResize?:boolean;blockImages?:boolean}|undefined, observation=false) {
  return async (ids: string[], visualIds = ids, materialize = true): Promise<PreparedInput> => {
    const paths: string[] = [], names: string[] = [], images: PreparedInput['images'] = [];
    for (const id of new Set(ids)) {
      signal.throwIfAborted();
      const file = await files.get(task.owner_id, id);
      checkAttachmentTarget(file, task.workspace_id, desktop);
      let path: string, absolutePath:string|undefined;
      if (desktop) {
        if (file.device_id && !task.parent_task_id) path = file.relative_path;
        else {
          path = `.zelos/runtime/inputs/${id}-${file.name.replace(/[<>:"|?*\\/]/g, '_')}`;
          if (materialize) {
            const buffer = await files.bytes(task.owner_id, id, signal);
            const imported=await devices.call(task.owner_id, { id: randomUUID(), taskId: task.id, runId: 'input-transfer',
              workspaceId: task.workspace_id, tool: 'import_file', args: { path, base64: buffer.toString('base64'),
                hash: createHash('sha256').update(buffer).digest('hex') } }, signal);
            absolutePath=imported.absolutePath;
          }
        }
      } else {
        path = `input/${id.slice(0, 8)}-${file.name.replace(/[<>:"|?*\\/]/g, '_')}`;
        if (materialize) await copyFile(file.path, await workspacePath(root, path));
      }
      // Paths are task-local and only contain a short UUID prefix on cloud.
      // Delegation and document APIs require the complete owned file identity.
      paths.push(JSON.stringify({ path, ...(absolutePath?{absolutePath}:{}), fileId: id, name: file.name, bytes: Number(file.size) }));
      if ((typeof vision==='function'?vision():vision) && !settings?.()?.blockImages && visualIds.includes(id) && isVisionImage(file.name)) {
        const prepared = await visionImage(file.device_id ? await files.bytes(task.owner_id, id, signal) : file.path, signal,{preserve:true});
        images.push(prepared.image);
        if(images.reduce((bytes,image)=>bytes+image.data.length,0)>64*1024*1024)throw Error('本次图片解码后超过 48 MiB，请启用自动缩放或分批发送；文件本身仍可通过读取工具使用');
        names.push(`${path}（发送尺寸 ${prepared.width}×${prepared.height}${/\.gif$/i.test(file.name)?'，GIF 首帧':''}）`);
      }
    }
    signal.throwIfAborted();
    return { images, text: (paths.length ? (observation
      ? '\n\n观察附件索引：直接查看本次附带图片；补充取证通过结果合同声明的字段提出。\n'
      : executionOnly()
      ? '\n\n调用方附件：已附带的视觉图片可直接查看；需要局部放大、重新读取或读取其他文本时使用 read。专业格式按项目 Skill 使用已有脚本或 MCP。path 是文件工具引用，命令使用 absolutePath（如有）；fileId 是完整附件标识：\n'
      : desktop
      ? '\n\n本机附加文件：文本/图片用 read，PDF/Office 用 read_file，扫描件用 ocr_file。path 是文件工具引用，命令和外部程序使用 absolutePath（如有）；fileId 是完整附件标识：\n'
      : '\n\n已附加文件：文本/图片用 read 按 path 读取，PDF/Office 用 read_file。派发后台任务时请显式传递本条消息中需要的完整 fileId，不能从路径截取或猜测 ID：\n') + paths.join('\n') : '')
      + (names.length ? '\n\n本次消息实际附带以下视觉图片，顺序对应：\n' + names.join('\n') : '') };
  };
}
