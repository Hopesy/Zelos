// Opt-in gateway probe. Credentials arrive only through stdin.
import { writeFile } from "node:fs/promises";
let input = "";
for await (const chunk of process.stdin) input += chunk;
const config = JSON.parse(input);
const results = await Promise.all(
  config.models.map(async (model) => {
    const started = Date.now(),
      result = { model, provider: "openai-responses", events: [], text: "" };
    const redact = (value) =>
      String(value).replaceAll(config.apiKey, "[REDACTED]");
    try {
      const response = await fetch(
        config.baseUrl.replace(/\/$/, "") + "/responses",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(config.timeoutMs || 90000),
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            input: [
              {
                role: "user",
                content: [{ type: "input_text", text: "Reply with OK only." }],
              },
            ],
            max_output_tokens: config.maxTokens || 128,
            stream: true,
            store: false,
          }),
        },
      );
      result.httpStatus = response.status;
      result.headersMs = Date.now() - started;
      console.log(
        JSON.stringify({
          model,
          httpStatus: response.status,
          headersMs: result.headersMs,
        }),
      );
      if (!response.ok)
        throw Error(redact(await response.text()).slice(0, 1000));
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = "",
        terminal = false;
      try {
        while (!terminal) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let lineEnd;
          while ((lineEnd = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, lineEnd).trim();
            buffer = buffer.slice(lineEnd + 1);
            if (!line.startsWith("data:") || line === "data: [DONE]") continue;
            const event = JSON.parse(line.slice(5).trim());
            if (!result.events.includes(event.type))
              result.events.push(event.type);
            if (event.type === "response.output_text.delta")
              result.text += event.delta;
            if (
              [
                "response.completed",
                "response.incomplete",
                "response.failed",
                "error",
              ].includes(event.type)
            ) {
              terminal = true;
              result.status = event.response?.status || event.type;
              result.usage = event.response?.usage;
              if (event.error || event.response?.error)
                result.error = redact(
                  JSON.stringify(event.error || event.response.error),
                );
            }
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      result.ok = result.status === "completed" && Boolean(result.text.trim());
    } catch (error) {
      result.ok = false;
      result.error = redact(error.message);
    }
    result.elapsedMs = Date.now() - started;
    console.log(JSON.stringify(result));
    return result;
  }),
);
if (config.reportPath)
  await writeFile(
    config.reportPath,
    JSON.stringify(
      { date: new Date().toISOString(), baseUrl: config.baseUrl, results },
      null,
      2,
    ) + "\n",
  );
process.exitCode = results.some((r) => r.ok) ? 0 : 1;
