import { Queue } from "bullmq";
import { createRedisConnection } from "../lib/redis";

export const AGENT_QUEUE = "agent-runs";
export const MAINTENANCE_QUEUE = "sandbox-maintenance";

export interface AgentJobData {
  runId: string;
}

/**
 * Agent runs can take minutes, so they never execute inside an HTTP request.
 * BullMQ persists jobs in Redis; if a worker dies mid-run the job is detected
 * as stalled and retried on another worker, and the runner resumes from the
 * workspace state.
 */
export const agentQueue = new Queue<AgentJobData>(AGENT_QUEUE, {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: "exponential", delay: 5_000 },
    removeOnComplete: { age: 24 * 3600, count: 1000 },
    removeOnFail: { age: 7 * 24 * 3600 },
  },
});

export const maintenanceQueue = new Queue(MAINTENANCE_QUEUE, { connection: createRedisConnection() });

export async function enqueueRun(runId: string) {
  // jobId = runId makes enqueueing idempotent.
  await agentQueue.add("run", { runId }, { jobId: runId });
}
