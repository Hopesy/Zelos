import http from "node:http";
const port = Number(process.argv[2]),
  path = process.argv[3] || "/";
if (
  !Number.isInteger(port) ||
  port < 1024 ||
  port > 65535 ||
  !path.startsWith("/") ||
  path.startsWith("//") ||
  /[\r\n]/.test(path)
)
  process.exit(1);
const request = http.get(
  { hostname: "127.0.0.1", port, path, timeout: 7000 },
  (response) => {
    let size = 0;
    const chunks = [];
    response.on("data", (chunk) => {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) {
        request.destroy();
        process.exit(1);
      }
      chunks.push(chunk);
    });
    response.on("end", () =>
      process.stdout.write(
        JSON.stringify({
          status: response.statusCode,
          type: response.headers["content-type"] || "application/octet-stream",
          body: Buffer.concat(chunks).toString("base64"),
        }),
      ),
    );
  },
);
request.on("timeout", () => request.destroy());
request.on("error", () => process.exit(1));
