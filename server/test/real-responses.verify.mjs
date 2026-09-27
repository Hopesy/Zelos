// Opt-in native Pi Responses check. Receives credentials on stdin, logs metadata only.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModelRuntime } from "../dist/model-runtime.js";
let input = "";
for await (const chunk of process.stdin) input += chunk;
const config = JSON.parse(input),
  dir = await mkdtemp(join(tmpdir(), "zelos-responses-native-"));
const report = {
  date: new Date().toISOString(),
  model: config.model,
  provider: "openai-responses",
  requests: [],
};
const started = Date.now();
try {
  const maxTokens = config.maxTokens || 1024;
  const runtime = await createModelRuntime(
    { ...config, provider: "openai-responses" },
    dir,
    maxTokens,
  );
  const response = await runtime.completeSimple(
    runtime.getModel("zelos", config.model),
    {
      messages: [
        { role: "user", content: "Reply OK only.", timestamp: Date.now() },
      ],
    },
    {
      maxTokens,
      signal: AbortSignal.timeout(90000),
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : {};
        if (config.minimalHeaders) {
          for (const name of [...headers.keys()])
            if (!["authorization", "content-type", "user-agent"].includes(name))
              headers.delete(name);
          headers.set("accept", "*/*");
          init = { ...init, headers };
        }
        const request = {
          url: String(url),
          userAgent: headers.get("user-agent"),
          accept: headers.get("accept"),
          bodyFields: Object.keys(body),
          model: body.model,
          maxOutputTokens: body.max_output_tokens,
          stream: body.stream,
        };
        report.requests.push(request);
        const result = await fetch(url, init);
        request.httpStatus = result.status;
        return result;
      },
    },
  );
  report.stopReason = response.stopReason;
  report.text = response.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("");
  report.usage = response.usage;
  if (response.errorMessage)
    report.error = response.errorMessage
      .replaceAll(config.apiKey, "[REDACTED]")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 1000);
  report.ok = Boolean(report.text) && response.stopReason === "stop";
} catch (error) {
  report.ok = false;
  report.error = error.message.replaceAll(config.apiKey, "[REDACTED]");
} finally {
  report.elapsedMs = Date.now() - started;
  await rm(dir, { recursive: true, force: true });
}
if (config.reportPath)
  await writeFile(config.reportPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
process.exitCode = report.ok ? 0 : 1;
