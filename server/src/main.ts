import "./bootstrap.js";
import { createApp } from "./app.js";
import { Config } from "./config.js";

const app = await createApp();
if (process.env.ZELOS_LAUNCHER === "1" && process.send) {
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    try { await app.close(); process.exit(0); }
    catch (error) { console.error(error); process.exit(1); }
  };
  process.on("message", message => {
    if ((message as { type?: string })?.type === "zelos-launcher-stop") void close();
  });
  process.on("disconnect", () => void close());
}
const config = app.get(Config);
await app.listen(config.port, config.host);
console.log(`Zelos ready at http://${config.host}:${config.port}`);
