import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { readFile } from "./guarded-fs.mjs";
import { ServicesService } from "./services.js";
import { remoteJson, remoteRequest } from "./http.js";

export async function multipartBody(
  fields: Record<string, string>,
  file?: { name: string; bytes: Buffer },
) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (file) form.set("file", new Blob([new Uint8Array(file.bytes)]), file.name);
  const request = new Request("https://multipart.invalid", {
    method: "POST",
    body: form,
  });
  return {
    body: Buffer.from(await request.arrayBuffer()),
    contentType: request.headers.get("content-type")!,
  };
}
export function assertMedia(bytes: Buffer, kind: "png" | "mp3" | "mp4") {
  if (!bytes.length || bytes.length > 20 * 1024 * 1024)
    throw new BadRequestException("媒体文件为空或超过 20 MB");
  const valid =
    kind === "png"
      ? bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : kind === "mp4"
        ? bytes.subarray(4, 8).toString() === "ftyp"
        : bytes.subarray(0, 3).toString() === "ID3" ||
          (bytes[0] === 255 && (bytes[1]! & 224) === 224);
  if (!valid)
    throw new BadRequestException(
      `供应商返回了无效的 ${kind.toUpperCase()} 文件`,
    );
  return bytes;
}
@Injectable()
export class MediaService {
  constructor(@Inject(ServicesService) private services: ServicesService) {}
  async execute(
    owner: string,
    kind: "image" | "speech" | "transcription" | "video",
    request: any,
    signal: AbortSignal,
    progress: (remoteId: string, status: any) => Promise<void>,
    file?: any,
    remoteId?: string,
    recovery?: {
      receipt?: any;
      beforeSubmit: () => Promise<void>;
      checkpoint: (value: any) => Promise<void>;
    },
  ) {
    const config = await this.services.require(owner, kind, request.serviceId);
    if (request.serviceUrl && request.serviceUrl !== config.base_url)
      throw new BadRequestException(
        "服务地址已变更，不能将已有作业发送到其他供应商",
      );
    if (!config.model)
      throw new BadRequestException("请在扩展服务中填写模型 ID");
    const headers = {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    };
    const json = (path: string, body?: unknown) =>
      remoteJson(config.base_url + path, {
        method: body ? "POST" : "GET",
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal,
        timeout: 120000,
        maxBytes: 28 * 1024 * 1024,
      });
    if (kind === "image") {
      let item =
        recovery?.receipt?.type === "image" ? recovery.receipt.data : undefined;
      if (!item) {
        await recovery?.beforeSubmit();
        const value = await json("/images/generations", {
          model: config.model,
          prompt: request.prompt,
          n: 1,
          size: request.size || "1024x1024",
          output_format: "png",
        });
        item = value.data?.[0];
        if (item) await recovery?.checkpoint({ type: "image", data: item });
      }
      let bytes: Buffer;
      if (typeof item?.b64_json === "string")
        bytes = Buffer.from(item.b64_json, "base64");
      else if (typeof item?.url === "string") {
        const response = await remoteRequest(item.url, {
          signal,
          redirects: 3,
          maxBytes: 20 * 1024 * 1024,
        });
        if (response.status !== 200)
          throw new BadRequestException("图片下载失败");
        bytes = response.body;
      } else throw new BadRequestException("供应商没有返回图片");
      return {
        files: [{ name: "生成图片.png", bytes: assertMedia(bytes, "png") }],
        text: String(item.revised_prompt || "").slice(0, 16000),
      };
    }
    if (kind === "speech") {
      if (recovery?.receipt?.type === "speech")
        return {
          files: [
            {
              name: "AI生成语音.mp3",
              bytes: assertMedia(
                Buffer.from(recovery.receipt.data, "base64"),
                "mp3",
              ),
            },
          ],
          text: "此语音由 AI 生成",
        };
      await recovery?.beforeSubmit();
      const response = await remoteRequest(config.base_url + "/audio/speech", {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: config.model,
          input: request.prompt,
          voice: request.voice || "coral",
          response_format: "mp3",
        }),
        signal,
        timeout: 120000,
        maxBytes: 20 * 1024 * 1024,
      });
      if (response.status !== 200)
        throw new BadRequestException(`语音服务返回 HTTP ${response.status}`);
      await recovery?.checkpoint({
        type: "speech",
        data: response.body.toString("base64"),
      });
      return {
        files: [
          { name: "AI生成语音.mp3", bytes: assertMedia(response.body, "mp3") },
        ],
        text: "此语音由 AI 生成",
      };
    }
    if (kind === "transcription") {
      if (!file || !/\.(mp3|mp4|mpeg|mpga|m4a|wav|webm|ogg)$/i.test(file.name))
        throw new BadRequestException("请选择音频或视频文件");
      let text =
        recovery?.receipt?.type === "transcription"
          ? recovery.receipt.data
          : undefined;
      if (text === undefined) {
        const form = await multipartBody(
          { model: config.model },
          { name: file.name, bytes: await readFile(file.path) },
        );
        await recovery?.beforeSubmit();
        const value = await remoteJson(
          config.base_url + "/audio/transcriptions",
          {
            method: "POST",
            headers: {
              Authorization: headers.Authorization,
              "Content-Type": form.contentType,
            },
            body: form.body,
            signal,
            timeout: 120000,
          },
        );
        if (typeof value.text !== "string")
          throw new BadRequestException("转写服务没有返回文字");
        text = value.text.slice(0, 100000);
        await recovery?.checkpoint({ type: "transcription", data: text });
      }
      return {
        files: [{ name: "语音转写.txt", bytes: Buffer.from(text) }],
        text,
      };
    }
    let id = remoteId;
    if (!id) {
      const form = await multipartBody({
        model: config.model,
        prompt: request.prompt,
        seconds: String(request.seconds || "4"),
        size: request.size || "1280x720",
      });
      await recovery?.beforeSubmit();
      const started = await remoteJson(config.base_url + "/videos", {
        method: "POST",
        headers: {
          Authorization: headers.Authorization,
          "Content-Type": form.contentType,
        },
        body: form.body,
        signal,
        timeout: 120000,
      });
      if (typeof started.id !== "string" || !/^[-\w]{1,200}$/.test(started.id))
        throw new BadRequestException("视频服务没有返回有效任务 ID");
      id = started.id;
      await progress(id!, started);
    }
    for (let count = 0; count < 180; count++) {
      signal.throwIfAborted();
      const status = await json("/videos/" + encodeURIComponent(id!));
      await progress(id!, { status: status.status, progress: status.progress });
      if (status.status === "failed")
        throw new BadRequestException(
          "供应商的视频生成任务失败，请检查供应商控制台",
        );
      if (status.status === "completed") {
        const response = await remoteRequest(
          config.base_url + "/videos/" + encodeURIComponent(id!) + "/content",
          {
            headers: { Authorization: headers.Authorization },
            signal,
            timeout: 60000,
            maxBytes: 20 * 1024 * 1024,
          },
        );
        if (response.status !== 200)
          throw new BadRequestException("视频下载失败");
        return {
          files: [
            { name: "生成视频.mp4", bytes: assertMedia(response.body, "mp4") },
          ],
          text: "AI 生成视频",
        };
      }
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", abort);
          resolve();
        }, 10000);
        signal.addEventListener("abort", abort, { once: true });
      });
    }
    throw new BadRequestException(
      "视频等待超过 30 分钟，可使用恢复操作继续获取已有任务",
    );
  }
}
