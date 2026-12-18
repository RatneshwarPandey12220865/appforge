import { buildApp } from "./app";
import { env } from "./config";
import { sql } from "./db/client";
import { workspacesRoot } from "./sandbox/workspace";
import fs from "node:fs/promises";

await fs.mkdir(workspacesRoot, { recursive: true });
const app = await buildApp();

try {
  await app.listen({ port: env.PORT, host: "0.0.0.0" });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

async function shutdown() {
  await app.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
