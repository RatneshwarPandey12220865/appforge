import { and, desc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requestCancel } from "../agent/runner";
import { assertCanStartRun, PLANS } from "../billing/credits";
import { db, schema } from "../db/client";
import { enqueueRun } from "../jobs/queue";
import { HttpError } from "../lib/errors";
import { redis } from "../lib/redis";
import { emitRunEvent, replayRunEvents, runEventHub, type StoredRunEvent } from "../realtime/events";
import { getOwnedProject, getOwnedRun } from "./helpers";

type Plan = keyof typeof PLANS;

/** Per-plan guards: credits, concurrent runs and hourly run quota. */
export async function createRunForProject(
  userId: string,
  plan: Plan,
  project: typeof schema.projects.$inferSelect,
  prompt: string,
) {
  await assertCanStartRun(userId, plan);
  const limits = PLANS[plan];

  const active = await db
    .select({ id: schema.runs.id })
    .from(schema.runs)
    .where(and(eq(schema.runs.userId, userId), inArray(schema.runs.status, ["queued", "running"])));
  if (active.length >= limits.maxConcurrentRuns) {
    throw new HttpError(429, `Your plan allows ${limits.maxConcurrentRuns} concurrent run(s). Wait for the current one to finish.`, "too_many_runs");
  }

  const hourKey = `quota:runs:${userId}:${new Date().toISOString().slice(0, 13)}`;
  const count = await redis.incr(hourKey);
  if (count === 1) await redis.expire(hourKey, 3600);
  if (count > limits.runsPerHour) {
    throw new HttpError(429, `Hourly run limit reached (${limits.runsPerHour}/hour on the ${plan} plan).`, "run_quota");
  }

  const [run] = await db.insert(schema.runs).values({ projectId: project.id, userId, prompt }).returning();
  await db.insert(schema.messages).values({ projectId: project.id, runId: run!.id, role: "user", content: prompt });
  await emitRunEvent(run!.id, { type: "status", status: "queued" });
  await enqueueRun(run!.id);
  return run!;
}

export async function runRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string } }>("/projects/:id/runs", { preHandler: app.authenticate }, async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const body = z.object({ prompt: z.string().min(1).max(8000) }).parse(req.body);
    const run = await createRunForProject(req.user.sub, req.user.plan, project, body.prompt);
    return { run };
  });

  app.get<{ Params: { id: string } }>("/projects/:id/runs", { preHandler: app.authenticate }, async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const rows = await db
      .select()
      .from(schema.runs)
      .where(eq(schema.runs.projectId, project.id))
      .orderBy(desc(schema.runs.createdAt))
      .limit(50);
    return { runs: rows };
  });

  app.get<{ Params: { id: string } }>("/runs/:id", { preHandler: app.authenticate }, async (req) => {
    return { run: await getOwnedRun(req.user.sub, req.params.id) };
  });

  app.post<{ Params: { id: string } }>("/runs/:id/cancel", { preHandler: app.authenticate }, async (req) => {
    const run = await getOwnedRun(req.user.sub, req.params.id);
    if (run.status === "queued" || run.status === "running") await requestCancel(run.id);
    return { ok: true };
  });

  /**
   * Server-Sent Events: replay persisted events, then stream live ones.
   * EventSource cannot send headers, so the JWT comes as ?token=.
   */
  app.get<{ Params: { id: string }; Querystring: { token?: string } }>("/runs/:id/events", async (req, reply) => {
    let userId: string;
    try {
      userId = app.jwt.verify<{ sub: string }>(req.query.token ?? "").sub;
    } catch {
      throw new HttpError(401, "Invalid token");
    }
    const run = await getOwnedRun(userId, req.params.id);

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Access-Control-Allow-Origin": req.headers.origin ?? "*",
    });

    let lastSeq = 0;
    let closed = false;
    const send = (e: StoredRunEvent) => {
      if (closed || e.seq <= lastSeq) return;
      lastSeq = e.seq;
      res.write(`id: ${e.seq}\nevent: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      if (e.type === "done") cleanup();
    };

    const buffered: StoredRunEvent[] = [];
    let replaying = true;
    const unsubscribe = runEventHub.subscribe(run.id, (e) => (replaying ? buffered.push(e) : send(e)));
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);
    function cleanup() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    }
    req.raw.on("close", cleanup);

    for (const e of await replayRunEvents(run.id)) send(e);
    replaying = false;
    for (const e of buffered.sort((a, b) => a.seq - b.seq)) send(e);
  });
}
