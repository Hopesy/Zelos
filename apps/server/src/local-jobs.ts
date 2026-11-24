import { createHash } from "node:crypto";
import { extname } from "node:path";
import { BadRequestException } from "@nestjs/common";
import { DeviceExecution, DeviceExecutionError } from "./device-execution.js";
import { FilesService } from "./files.js";

export const localJobKinds = new Set(["pdf", "ocr", "convert", "code"]);
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const safeName = (value: string) => value.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 80) || "成果";
const outputText = (value: any) => (value.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");

/** Each step keeps its call ID across retries, including after a cloud restart. */
export async function runLocalJob(devices: DeviceExecution, files: FilesService, job: any, source: any, signal: AbortSignal) {
  const request = job.request, workspaceId = request.workspaceId;
  const target = await devices.target(job.owner_id, workspaceId);
  const invoke = (step: string, tool: string, args: any) => devices.call(job.owner_id, {
    id: hash(JSON.stringify(["workbench", job.id, step])), taskId: job.task_id || job.id,
    runId: "workbench:" + job.id, workspaceId, tool, args,
    // Workbench jobs are explicitly submitted by their owner; like cloud jobs,
    // they do not ask for a second, platform-specific authorization.
    authorized: true,
  }, signal);
  const outputDir = `Zelos成果/${job.id}`;
  let input: string | undefined;
  if (job.kind !== "pdf" && (request.inputPath || source)) {
    if (source?.device_id && source.execution_workspace_id !== workspaceId) throw new BadRequestException("资料属于其他本机工作空间，请选择对应空间");
    if (request.inputPath || source?.device_id) {
      const info = source ? { path: source.relative_path, hash: source.content_hash, name: source.name }
        : await invoke("source-snapshot", "snapshot_file", { path: request.inputPath });
      input = `.zelos/runtime/inputs/jobs/${job.id}/input${extname(info.name).toLowerCase()}`;
      const staged=await invoke("stage-input", "stage_file", { source: info.path, hash: info.hash, path: input });
      input=staged.absolutePath||input;
    } else {
      const bytes = await files.bytes(job.owner_id, source.id);
      if (bytes.length > 20 * 1024 * 1024) throw new BadRequestException("输入文件不能超过 20 MB");
      input = `.zelos/runtime/inputs/jobs/${job.id}/input${extname(source.name).toLowerCase()}`;
      const staged=await invoke("stage-input", "import_file", { path: input, hash: hash(bytes), base64: bytes.toString("base64") });
      input=staged.absolutePath||input;
    }
  }
  let result: any, text = "", warnings: string[] = [];
  if (job.kind === "pdf") {
    result = await invoke("pdf", "create_pdf", { path: `${outputDir}/${safeName(request.title || "文档")}.pdf`, title: request.title || "文档", content: request.prompt });
    text = "PDF 已保存到本机工作空间。";
  } else if (job.kind === "convert") {
    if (!input) throw new BadRequestException("请选择原稿");
    const info = await invoke("capabilities", "workspace_info", {});
    if (!info.office) throw new BadRequestException("请先在对应桌面端安装本机文档引擎");
    result = await invoke("convert", "convert_document", { path: input, outputPath: `${outputDir}/转换结果.${request.format}`, format: request.format });
    text = "文档已在本机转换，请核对排版。";
  } else if (job.kind === "ocr") {
    if (!input) throw new BadRequestException("请选择扫描件或图片");
    let offset: number | null = 0;
    while (offset !== null) {
      signal.throwIfAborted();
      const page = JSON.parse(outputText(await invoke("ocr:" + offset, "ocr_file", { path: input, language: request.language || "chi_sim", offset, length: 16000 })));
      text += page.content; warnings = page.warnings || [];
      if (text.length > 1_000_000 || (page.nextOffset !== null && (!Number.isInteger(page.nextOffset) || page.nextOffset <= offset))) throw Error("识别结果分页无效或超过上限");
      offset = page.nextOffset;
    }
    result = await invoke("ocr-output", "write", { path: `${outputDir}/识别结果.txt`, content: text });
  } else if (job.kind === "code") {
    const windows = target.platform === "win32";
    // Workbench JavaScript keeps its CommonJS contract even when the executor
    // state directory is inside a project whose package.json declares ESM.
    const suffix = request.language === "python" ? "py" : request.language === "javascript" ? "cjs" : windows ? "ps1" : "sh";
    const script = `.zelos/runtime/inputs/jobs/${job.id}/script.${suffix}`;
    const bytes = Buffer.from((windows && suffix === "ps1" ? "\uFEFF$ErrorActionPreference = 'Stop'\n" : "") + request.prompt, "utf8");
    const staged=await invoke("code-input", "import_file", { path: script, hash: hash(bytes), base64: bytes.toString("base64") });
    const executable = request.language === "python" ? (windows ? "python" : "python3") : request.language === "javascript" ? "node" : windows ? "powershell.exe -NoProfile -File" : "bash";
    const quote = (value: string) => "'" + value.replaceAll("'", windows ? "''" : "'\\''") + "'";
    const command = windows
      ? `New-Item -ItemType Directory -Force -Path '${outputDir}' | Out-Null; $env:ZELOS_INPUT = ${quote(input || "")}; $env:ZELOS_OUTPUT_DIR = '${outputDir}'; & ${executable} ${quote(staged.absolutePath||script)}; exit $LASTEXITCODE`
      : `mkdir -p '${outputDir}' && ZELOS_INPUT=${quote(input || "")} ZELOS_OUTPUT_DIR='${outputDir}' ${executable} ${quote(staged.absolutePath||script)}`;
    const execution = await invoke("code-execute", windows ? "powershell" : "bash", { command });
    if (execution.isError) throw new DeviceExecutionError(outputText(execution), "EXECUTION_UNCERTAIN");
    text = outputText(execution);
    result = await invoke("code-log", "write", { path: `${outputDir}/执行日志.txt`, content: text });
    warnings = ["代码使用本机权限执行；生成的其他文件保留在工作空间中。"];
  } else throw new BadRequestException("此工具暂不支持本机执行");
  if (!result?.localFile) throw Error("本机作业没有返回成果登记信息");
  return { localFiles: [result.localFile], files: [], text, warnings };
}
