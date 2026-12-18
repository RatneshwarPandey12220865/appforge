import { Worker } from "bullmq";
import { eq } from "drizzle-orm";
import { executeRun } from "./agent/runner";
import { db, schema, sql } from "./db/client";
import { AGENT_QUEUE, type AgentJobData, MAINTENANCE_QUEUE, maintenanceQueue } from "./jobs/queue";
import { createRedisConnection } from "./lib/redis";
import { sandboxes } from "./sandbox/manager";

const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 4);

const agentWorker = new Worker<AgentJobData>(
  AGENT_QUEUE,
  async (job) => {
    console.log(`[worker] run ${job.data.runId} (attempt ${job.attemptsMade + 1})`);
    await executeRun(job.data.runId, job.attemptsMade + 1);
  },
  {
    connection: createRedisConnection(),
    concurrency,
    // A run can legitimately take many minutes; extend the lock instead of failing.
    lockDuration: 5 * 60_000,
    stalledInterval: 60_000,
    maxStalledCount: 1,
  },
);

agentWorker.on("failed", (job, err) => console.error(`[worker] job ${job?.id} failed:`, err.message));

/** Single repeatable job: whichever worker picks it up keeps the warm pool full and reaps idle sandboxes. */
const maintenanceWorker = new Worker(
  MAINTENANCE_QUEUE,
  async () => {
    const reaped = await sandboxes.reapIdle(async (projectId) => {
      const [p] = await db.select({ slug: schema.projects.slug }).from(schema.projects).where(eq(schema.projects.id, projectId));
      return p?.slug ?? null;
    });
    const added = await sandboxes.fillPool();
    if (reaped.length || added) console.log(`[maintenance] reaped=${reaped.length} warmed=${added}`);
  },
  { connection: createRedisConnection(), concurrency: 1 },
);

await maintenanceQueue.upsertJobScheduler("sandbox-maintenance", { every: 60_000 }, { name: "tick" });

console.log(`[worker] listening on "${AGENT_QUEUE}" with concurrency ${concurrency} (sandbox driver: ${sandboxes.driverName})`);

async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received, draining...`);
  // close() waits for in-flight jobs to finish before resolving.
  await Promise.allSettled([agentWorker.close(), maintenanceWorker.close()]);
  await sql.end({ timeout: 5 });
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
