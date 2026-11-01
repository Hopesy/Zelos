import { requireDocumentTools } from './image-profile.js';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ConflictException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  readFile,
  writeFile,
  mkdir,
  rename,
  stat,
  unlink,
} from "./guarded-fs.mjs";
import { basename, resolve } from "node:path";
import { Config } from "./config.js";
import { resourceAccess } from "./access.js";
import { Database } from "./database.js";
import { FilesService } from "./files.js";
import { OcrService } from "./ocr.js";
import { PdfService } from "./pdf.js";
import { SandboxService } from "./sandbox.js";
import { MediaService } from "./media.js";
import { ServicesService } from "./services.js";
import { ActivityService } from "./activity.js";
import { DeviceExecution, DeviceExecutionError } from "./device-execution.js";
import { localJobKinds, runLocalJob } from "./local-jobs.js";
import { requireActiveWorkspace } from "./workspace-lifecycle.js";
export const jobKinds = [
  "ocr",
  "pdf",
  "convert",
  "code",
  "browser",
  "image",
  "speech",
  "transcription",
  "video",
] as const;
export type JobKind = (typeof jobKinds)[number];
@Injectable()
export class JobsService {
  private running = new Map<string, AbortController>();
  private pending = new Set<Promise<void>>();
  private timer?: NodeJS.Timeout;
  private busy = false;
  private stopping = false;
  constructor(
    @Inject(Database) private db: Database,
    @Inject(FilesService) private files: FilesService,
    @Inject(OcrService) private ocr: OcrService,
    @Inject(PdfService) private pdf: PdfService,
    @Inject(SandboxService) private sandbox: SandboxService,
    @Inject(MediaService) private media: MediaService,
    @Inject(ServicesService) private services: ServicesService,
    @Inject(Config) private config: Config,
    @Inject(ActivityService) private activity: ActivityService,
    @Inject(DeviceExecution) private devices: DeviceExecution,
  ) {}
  async onApplicationBootstrap() {
    await this.db.query(
      "UPDATE integration_jobs SET status=CASE WHEN kind='video' AND remote_id IS NOT NULL THEN 'queued' ELSE 'interrupted' END,error='服务重启，未重复提交生成请求',updated=now() WHERE status='running'",
    );
    this.timer = setInterval(() => void this.tick(), 500);
    this.timer.unref();
  }
  private async taskAccess(owner: string, id: string, write = false) {
    const task = await this.db.one(
      `SELECT * FROM tasks WHERE id=$1 AND ${resourceAccess("tasks", "$2")}`,
      [id, owner],
    );
    if (!task || (write && task.owner_id !== owner))
      throw new NotFoundException("任务不存在或没有操作权限");
    return task;
  }
  private cachePath(job: any) {
    return resolve(
      this.config.dataDir,
      "job-receipts",
      job.owner_id,
      job.id + ".json",
    );
  }
  private async receipt(job: any) {
    try {
      return JSON.parse(await readFile(this.cachePath(job), "utf8"));
    } catch (error: any) {
      if (error.code === "ENOENT") return undefined;
      throw new BadRequestException("生成回执损坏，请检查备份或重新生成");
    }
  }
  private async publicJob(job: any, readOnly = false) {
    const cached = await stat(this.cachePath(job))
      .then((s) => s.isFile())
      .catch(() => false);
    const terminal = ["failed", "cancelled", "interrupted"].includes(
      job.status,
    );
    const remoteFailed = job.result?.progress?.status === "failed";
    const retryMode =
      !terminal || readOnly || (job.request?.workspaceId && ["TOOL_ERROR", "EXECUTION_UNCERTAIN"].includes(job.result?.executionError))
        ? null
        : job.request?.workspaceId ? "resume"
        : cached || (job.remote_id && !remoteFailed)
          ? "resume"
          : job.submission_started
            ? "confirm"
            : "retry";
    return {
      id: job.id,
      task_id: job.task_id,
      kind: job.kind,
      status: job.status,
      phase: job.phase,
      attempts: job.attempts,
      request: { title: job.request?.title, fileId: job.request?.fileId, workspaceId: job.request?.workspaceId },
      result: {
        ...job.result,
        text: String(job.result?.text || "").slice(0, 4000),
        textTruncated: String(job.result?.text || "").length > 4000,
      },
      error: job.error,
      created: job.created,
      updated: job.updated,
      retryMode,
      canRegenerate:
        terminal &&
        !readOnly &&
        job.submission_started &&
        ["image", "speech", "transcription", "video"].includes(job.kind),
      readOnly,
    };
  }
  async list(owner: string, taskId?: string) {
    const task = taskId ? await this.taskAccess(owner, taskId) : null;
    const rows = await this.db.rows(
      taskId
        ? "SELECT * FROM integration_jobs WHERE task_id=$1 ORDER BY created DESC LIMIT 100"
        : `SELECT j.* FROM integration_jobs j WHERE j.owner_id=$1 AND (j.task_id IS NULL OR EXISTS(SELECT 1 FROM tasks WHERE tasks.id=j.task_id AND ${resourceAccess("tasks", "$1")})) ORDER BY j.created DESC LIMIT 100`,
      [taskId || owner],
    );
    return Promise.all(
      rows.map((job) => this.publicJob(job, !!task && task.owner_id !== owner)),
    );
  }
  async get(owner: string, id: string) {
    const job = await this.db.one(
      "SELECT * FROM integration_jobs WHERE id=$1 AND owner_id=$2",
      [id, owner],
    );
    if (!job) throw new NotFoundException("作业不存在");
    if (job.task_id) await this.taskAccess(owner, job.task_id, true);
    return job;
  }
  async create(owner: string, kind: JobKind, request: any, taskId?: string) {
    if (!request.workspaceId && ['pdf', 'ocr', 'convert'].includes(kind)) requireDocumentTools();
    const linkedTask = taskId ? await this.taskAccess(owner, taskId, true) : null;
    if (request.workspaceId) {
      if (!localJobKinds.has(kind)) throw new BadRequestException("该工具暂不支持本机执行");
      const target = await this.devices.target(owner, request.workspaceId);
      if (!this.devices.online(target.device_id)) throw new DeviceExecutionError("本地执行环境未就绪，请检查本地文件夹后再执行");
      if (request.fileId && request.inputPath) throw new BadRequestException("请选择资料文件或输入本机路径中的一种");
    } else if (request.inputPath) throw new BadRequestException("本机路径需要选择本机工作空间");
    if (
      ["image", "speech", "video", "code", "pdf"].includes(kind) &&
      !request.prompt?.trim()
    )
      throw new BadRequestException("请输入内容");
    if (["ocr", "convert", "transcription"].includes(kind) && !request.fileId && !request.inputPath)
      throw new BadRequestException("请选择资料文件");
    if (kind === "browser" && !request.url)
      throw new BadRequestException("请输入网页地址");
    if (
      kind === "code" &&
      !["python", "javascript", "shell"].includes(request.language)
    )
      throw new BadRequestException("请选择执行语言");
    if (
      kind === "ocr" &&
      request.language &&
      !["chi_sim", "eng"].includes(request.language)
    )
      throw new BadRequestException("请选择 OCR 语言");
    if (
      kind === "convert" &&
      !["pdf", "docx", "xlsx", "pptx"].includes(request.format)
    )
      throw new BadRequestException("请选择输出格式");
    if (request.fileId) {
      const file = await this.files.get(owner, request.fileId);
      if (file.device_id && file.execution_workspace_id !== request.workspaceId) throw new BadRequestException("本机资料需要选择对应的本机工作空间");
    }
    if (["image", "speech", "transcription", "video"].includes(kind)) {
      const service = await this.services.require(
        owner,
        kind as any,
        request.serviceId,
      );
      request = {
        ...request,
        serviceId: service.id,
        serviceUrl: service.base_url,
      };
    }
    return this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, request.workspaceId);
      await requireActiveWorkspace(tx, owner, linkedTask?.workspace_id);
      if (request.idempotencyKey) {
        const previous = (
          await tx.query(
            "SELECT id,kind,status,request,result,error,created,task_id FROM integration_jobs WHERE owner_id=$1 AND idempotency_key=$2",
            [owner, request.idempotencyKey],
          )
        ).rows[0];
        if (previous) {
          if (previous.task_id !== (taskId || null) || previous.kind !== kind)
            throw new ConflictException("提交标识已用于其他任务或作业类型");
          return previous;
        }
      }
      const count = (
        await tx.query(
          "SELECT count(*) AS n FROM integration_jobs WHERE owner_id=$1 AND status IN ('queued','running')",
          [owner],
        )
      ).rows[0];
      if (Number(count.n) >= 5)
        throw new BadRequestException("每个账号最多同时保留 5 个待执行作业");
      const id = randomUUID();
      return (
        await tx.query(
          "INSERT INTO integration_jobs(id,owner_id,service_id,kind,request,idempotency_key,task_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,kind,status,request,result,error,created,task_id",
          [
            id,
            owner,
            request.serviceId || null,
            kind,
            JSON.stringify(request),
            request.idempotencyKey || null,
            taskId || null,
          ],
        )
      ).rows[0];
    });
  }
  async cancel(owner: string, id: string) {
    const job = await this.get(owner, id);
    await this.db.query(
      "UPDATE integration_jobs SET status='cancelled',error=$2,updated=now() WHERE id=$1 AND status IN ('queued','running')",
      [
        id,
        ["image", "speech", "transcription", "video"].includes(job.kind)
          ? "已停止本地等待；已提交的供应商任务可能仍运行和计费"
          : "已停止作业",
      ],
    );
    this.running.get(id)?.abort();
    return this.get(owner, id);
  }
  async resume(owner: string, id: string) {
    return this.retry(owner, id, false);
  }
  async retry(owner: string, id: string, allowResubmit = false) {
    const job = await this.get(owner, id),
      view = await this.publicJob(job);
    if (["queued", "running"].includes(job.status)) return view;
    if (job.status === "completed")
      throw new BadRequestException("作业已经完成");
    if (this.running.has(id))
      throw new ConflictException("正在停止上一次执行，请稍后再试");
    if (job.request?.workspaceId && !view.retryMode) throw new ConflictException("请先核对本机结果及错误，修正后创建新作业；不能自动重放该操作");
    if (view.retryMode === "confirm" && !allowResubmit)
      throw new ConflictException(
        "无法确认上次请求是否已产生费用。确认重新生成后才能再次提交。",
      );
    if (job.service_id)
      await this.services.require(owner, job.kind, job.service_id);
    await this.db.transaction(async (tx) => {
      await tx.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [owner]);
      await requireActiveWorkspace(tx, owner, job.request?.workspaceId);
      const linkedTask = job.task_id && (await tx.query("SELECT workspace_id FROM tasks WHERE id=$1 AND owner_id=$2", [job.task_id, owner])).rows[0];
      await requireActiveWorkspace(tx, owner, linkedTask?.workspace_id);
      const current = (
        await tx.query(
          "SELECT status FROM integration_jobs WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (
        !current ||
        !["failed", "cancelled", "interrupted"].includes(current.status)
      )
        return;
      const count = (
        await tx.query(
          "SELECT count(*) AS n FROM integration_jobs WHERE owner_id=$1 AND status IN ('queued','running')",
          [owner],
        )
      ).rows[0];
      if (Number(count.n) >= 5)
        throw new BadRequestException("请等待其他作业完成");
      const resubmit =
        allowResubmit &&
        ["image", "speech", "transcription", "video"].includes(job.kind);
      if (resubmit)
        await unlink(this.cachePath(job)).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      await tx.query(
        "UPDATE integration_jobs SET status='queued',error=NULL,attempts=attempts+1,remote_id=CASE WHEN $2 THEN NULL ELSE remote_id END,submission_started=CASE WHEN $2 THEN false ELSE submission_started END,result=CASE WHEN $2 THEN '{}'::jsonb ELSE result END,phase=CASE WHEN $2 THEN 'prepare' ELSE phase END,updated=now() WHERE id=$1 AND status IN ('failed','cancelled','interrupted')",
        [id, resubmit],
      );
    });
    return this.publicJob(await this.get(owner, id));
  }
  private async tick() {
    if (this.busy || this.stopping || this.running.size >= 2) return;
    this.busy = true;
    try {
      const jobs = await this.db.rows(
        "SELECT * FROM integration_jobs WHERE status='queued' ORDER BY created LIMIT $1",
        [2 - this.running.size],
      );
      for (const job of jobs) {
        if (this.stopping) break;
        const changed = await this.db.transaction(async tx=>{
          await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[job.owner_id]);
          return (await tx.query(`UPDATE integration_jobs j SET status='running',updated=now() WHERE j.id=$1 AND j.status='queued'
            AND NOT EXISTS(SELECT 1 FROM tasks t WHERE t.owner_id=j.owner_id AND t.file_checkpoint_operation->>'status'='running'
              AND (t.id=j.task_id OR t.workspace_id=j.request->>'workspaceId' OR t.workspace_id=(SELECT workspace_id FROM tasks WHERE id=j.task_id))) RETURNING id`,[job.id])).rows[0];
        });
        if (!changed) continue;
        const controller = new AbortController();
        this.running.set(job.id, controller);
        const work = this.execute(job, controller.signal)
          .catch((error) =>
            console.error(
              "Job persistence:",
              error instanceof Error ? error.name : "error",
            ),
          )
          .finally(() => {
            this.running.delete(job.id);
            this.pending.delete(work);
          });
        this.pending.add(work);
      }
    } catch (error) {
      console.error(
        "Job queue:",
        error instanceof Error ? error.name : "error",
      );
    } finally {
      this.busy = false;
    }
  }
  private async execute(job: any, signal: AbortSignal) {
    const request = job.request;
    let created: string[] = [];
    try {
      const linkedTask = job.task_id
        ? await this.taskAccess(job.owner_id, job.task_id, true)
        : null;
      const file = request.fileId
        ? await this.files.get(job.owner_id, request.fileId)
        : null;
      let result: any = { files: [], text: "" };
      if (request.workspaceId) {
        result = await runLocalJob(this.devices, this.files, job, file, signal);
      } else if (job.kind === "ocr") {
        if (!file) throw new BadRequestException("请选择扫描件或图片");
        const content = await this.ocr.read(
          file.path,
          file.name,
          request.language || "chi_sim",
          signal,
        );
        result = {
          files: [
            {
              name: file.name.replace(/\.[^.]+$/, "") + "-OCR.txt",
              bytes: Buffer.from(content.content),
            },
          ],
          text: content.content,
          warnings: content.warnings,
        };
      } else if (job.kind === "pdf") {
        result.files = [
          {
            name: (request.title || "文档") + ".pdf",
            bytes: await this.pdf.create(
              request.title || "文档",
              request.prompt || "",
            ),
          },
        ];
      } else if (["code", "browser", "convert"].includes(job.kind)) {
        if (job.kind === "convert" && !file)
          throw new BadRequestException("请选择需要转换的文件");
        const name = file ? "input/" + basename(file.name) : "";
        const output = await this.sandbox.run(
          {
            kind: job.kind,
            language: request.language,
            code: request.prompt,
            url: request.url,
            actions: request.actions,
            path: name,
            format: request.format,
            files: file
              ? [{ name, data: (await readFile(file.path)).toString("base64") }]
              : [],
          },
          signal,
        );
        if (
          output.result?.exitCode !== undefined &&
          output.result.exitCode !== 0
        )
          throw new BadRequestException(
            `执行退出码 ${output.result.exitCode}：${String(output.result.stderr || "请检查输入内容").slice(0, 350)}`,
          );
        if (
          job.kind === "convert" &&
          !output.files.some((entry) =>
            entry.name.toLowerCase().endsWith("." + request.format),
          )
        )
          throw new BadRequestException(
            "文档转换没有生成目标文件，请检查原文件与输出格式",
          );
        if (!Array.isArray(output.files) || output.files.length > 20)
          throw new BadRequestException("隔离环境返回的文件清单无效");
        result = {
          files: output.files.map((entry) => ({
            name: basename(String(entry.name)),
            bytes: Buffer.from(String(entry.data), "base64"),
          })),
          text: JSON.stringify(output.result, null, 2).slice(0, 100000),
        };
        if (["code", "browser"].includes(job.kind))
          result.files.push({
            name: job.kind === "code" ? "执行日志.txt" : "网页内容.txt",
            bytes: Buffer.from(result.text),
          });
      } else
        result = await this.media.execute(
          job.owner_id,
          job.kind,
          request,
          signal,
          async (remoteId, status) => {
            await this.db.query(
              "UPDATE integration_jobs SET remote_id=$2,result=$3,phase='retrieve',updated=now() WHERE id=$1",
              [job.id, remoteId, JSON.stringify({ progress: status })],
            );
          },
          file,
          job.remote_id,
          {
            receipt: await this.receipt(job),
            beforeSubmit: async () => {
              await this.db.query(
                "UPDATE integration_jobs SET phase='submit',submission_started=true WHERE id=$1",
                [job.id],
              );
            },
            checkpoint: async (value: any) => {
              const path = this.cachePath(job);
              await mkdir(resolve(path, ".."), { recursive: true });
              const temporary = path + ".tmp";
              await writeFile(temporary, JSON.stringify(value), {
                mode: 0o600,
              });
              await rename(temporary, path);
              await this.db.query(
                "UPDATE integration_jobs SET phase='retrieve',updated=now() WHERE id=$1",
                [job.id],
              );
            },
          },
        );
      signal.throwIfAborted();
      await this.db.query(
        "UPDATE integration_jobs SET phase='save' WHERE id=$1",
        [job.id],
      );
      const outputs: Awaited<ReturnType<FilesService["put"]>>[] = [];
      for (const info of result.localFiles || []) {
        signal.throwIfAborted();
        const saved = await this.files.registerLocal({ id: linkedTask?.id || null, owner_id: job.owner_id, workspace_id: request.workspaceId, project_id: linkedTask?.project_id }, info);
        outputs.push(saved);
      }
      for (const item of result.files) {
        signal.throwIfAborted();
        const saved = await this.files.put(
          job.owner_id,
          item.name,
          item.bytes,
          {
            kind: "artifact",
            taskId: linkedTask?.id,
            projectId: linkedTask?.project_id,
          },
        );
        created.push(saved.id);
        outputs.push(saved);
      }
      signal.throwIfAborted();
      const saved = await this.db.transaction(async (tx) => {
        const changed = (
          await tx.query(
            "UPDATE integration_jobs SET status='completed',phase='done',result=$2,error=NULL,updated=now() WHERE id=$1 AND status='running' RETURNING id",
            [
              job.id,
              JSON.stringify({
                files: outputs,
                text: result.text || "",
                warnings: result.warnings || [],
              }),
            ],
          )
        ).rows[0];
        if (changed)
          await this.activity.notify(tx, {
            owner: job.owner_id,
            key: `job:${job.id}:${job.attempts}:completed`,
            title:
              request.title ||
              (
                {
                  image: "图片生成",
                  speech: "语音合成",
                  video: "视频生成",
                  transcription: "语音转写",
                  pdf: "生成 PDF",
                  ocr: "扫描识别",
                  convert: "文档转换",
                  code: "代码执行",
                  browser: "浏览网页",
                } as Record<string, string>
              )[job.kind] ||
              "后台作业",
            status: "completed",
            jobId: job.id,
            taskId: job.task_id,
          });
        return changed;
      });
      if (!saved) throw new Error("作业已取消");
      created = [];
    } catch (error) {
      for (const id of created)
        await this.files.remove(job.owner_id, id).catch(() => {});
      let message = error instanceof Error ? error.message : "执行失败";
      if (request.workspaceId && error instanceof DeviceExecutionError) {
        await this.db.query("UPDATE integration_jobs SET result=result || $2::jsonb WHERE id=$1", [job.id, JSON.stringify({ executionError: error.code })]);
      }
      if (request.serviceId) {
        const service = await this.services
          .get(job.owner_id, request.serviceId)
          .catch(() => null);
        if (service?.apiKey)
          message = message.replaceAll(service.apiKey, "[REDACTED]");
      }
      await this.db.transaction(async (tx) => {
        const changed = (
          await tx.query(
            "UPDATE integration_jobs SET status=$2,error=$3,updated=now() WHERE id=$1 AND status='running' RETURNING id",
            [
              job.id,
              this.stopping ? "interrupted" : "failed",
              message.slice(0, 500),
            ],
          )
        ).rows[0];
        if (changed)
          await this.activity.notify(tx, {
            owner: job.owner_id,
            key: `job:${job.id}:${job.attempts}:failed`,
            title: request.title || "后台作业未完成",
            status: this.stopping ? "interrupted" : "failed",
            jobId: job.id,
            taskId: job.task_id,
          });
      });
    }
  }
  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    while (this.busy) await new Promise((resolve) => setTimeout(resolve, 20));
    for (const controller of this.running.values()) controller.abort();
    await Promise.allSettled([...this.pending]);
  }
}
