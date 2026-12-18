import { EventEmitter } from "node:events";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { createRedisConnection, redis } from "../lib/redis";

export type RunEvent =
  | { type: "status"; status: "queued" | "running" | "succeeded" | "failed" | "cancelled" }
  | { type: "token"; text: string }
  | { type: "assistant_message"; text: string }
  | { type: "tool_call"; id: string; name: string; summary: string }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string }
  | { type: "file"; action: "write" | "delete"; path: string; diff?: string }
  | { type: "terminal"; data: string }
  | { type: "heal"; attempt: number; errors: string }
  | { type: "usage"; creditsUsed: number; balance: number }
  | { type: "checkpoint"; oid: string; message: string }
  | { type: "preview"; url: string }
  | { type: "error"; message: string }
  | { type: "done"; status: "succeeded" | "failed" | "cancelled" };

export type StoredRunEvent = RunEvent & { seq: number };

/** High-frequency events are streamed live but not persisted for replay. */
const TRANSIENT = new Set<RunEvent["type"]>(["token", "terminal"]);
const channel = (runId: string) => `run:${runId}`;

export async function emitRunEvent(runId: string, event: RunEvent): Promise<void> {
  const seq = await redis.incr(`run:${runId}:seq`);
  const stored: StoredRunEvent = { ...event, seq };
  if (!TRANSIENT.has(event.type)) {
    await db.insert(schema.runEvents).values({ runId, seq, type: event.type, payload: stored });
  }
  await redis.publish(channel(runId), JSON.stringify(stored));
}

export async function replayRunEvents(runId: string): Promise<StoredRunEvent[]> {
  const rows = await db
    .select({ payload: schema.runEvents.payload })
    .from(schema.runEvents)
    .where(eq(schema.runEvents.runId, runId))
    .orderBy(asc(schema.runEvents.seq));
  return rows.map((r) => r.payload as StoredRunEvent);
}

/**
 * One Redis subscriber per process, fanned out to any number of SSE clients
 * through an in-memory EventEmitter.
 */
class RunEventHub {
  private emitter = new EventEmitter();
  private sub = createRedisConnection();
  private started = false;

  constructor() {
    this.emitter.setMaxListeners(0);
  }

  private start() {
    if (this.started) return;
    this.started = true;
    void this.sub.psubscribe("run:*");
    this.sub.on("pmessage", (_pattern, ch, message) => {
      this.emitter.emit(ch, JSON.parse(message) as StoredRunEvent);
    });
  }

  subscribe(runId: string, listener: (e: StoredRunEvent) => void): () => void {
    this.start();
    this.emitter.on(channel(runId), listener);
    return () => this.emitter.off(channel(runId), listener);
  }
}

export const runEventHub = new RunEventHub();
