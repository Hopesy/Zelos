import "dotenv/config";
import { createApp } from "./app.js";
import { Config } from "./config.js";

const app = await createApp();
const config = app.get(Config);
await app.listen(config.port, config.host);
console.log(`Zelos ready at http://${config.host}:${config.port}`);
