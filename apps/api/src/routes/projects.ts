import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import fs from "node:fs/promises";
import { customAlphabet } from "nanoid";
import { z } from "zod";
import { recordRuntimeError } from "../agent/tools";
import { previewUrlFor } from "../config";
import { db, schema } from "../db/client";
import { exportToGitHub } from "../deploy/github";
import { deployToVercel, waitForVercel } from "../deploy/vercel";
import { badRequest } from "../lib/errors";
import { sandboxes } from "../sandbox/manager";
import * as ws from "../sandbox/workspace";
import { commitAll, initRepo, listCheckpoints, restoreCheckpoint } from "../versioning/git";
import { getOwnedProject } from "./helpers";
import { createRunForProject } from "./runs";

const slugId = customAlphabet("abcdefghijklmnopqrstuvwxyz0123456789", 10);

const CreateBody = z.object({
  name: z.string().min(1).max(80).optional(),
  prompt: z.string().min(1).max(8000).optional(),
});

function nameFromPrompt(prompt?: string) {
  if (!prompt) return "Untitled app";
  const words = prompt.replace(/^(build|create|make)\s+(me\s+)?(an?\s+)?/i, "").split(/\s+/).slice(0, 5).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export async function projectRoutes(app: FastifyInstance) {
  app.addHook("preHandler", app.authenticate);

  app.get("/", async (req) => {
    const rows = await db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.userId, req.user.sub))
      .orderBy(desc(schema.projects.updatedAt));
    return { projects: rows.map((p) => ({ ...p, previewUrl: previewUrlFor(p.slug) })) };
  });

  app.post("/", async (req) => {
    const body = CreateBody.parse(req.body ?? {});
    const [project] = await db
      .insert(schema.projects)
      .values({ userId: req.user.sub, name: body.name ?? nameFromPrompt(body.prompt), slug: slugId(), description: body.prompt })
      .returning();
    const dir = await ws.scaffoldFromTemplate(project!.id, project!.template);
    await initRepo(dir);
    await commitAll(dir, "Initial template");

    let runId: string | null = null;
    if (body.prompt) {
      const run = await createRunForProject(req.user.sub, req.user.plan, project!, body.prompt);
      runId = run.id;
    }
    return { project: { ...project!, previewUrl: previewUrlFor(project!.slug) }, runId };
  });

  app.get<{ Params: { id: string } }>("/:id", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const handle = await sandboxes.getHandle(project.id);
    return { project: { ...project, previewUrl: previewUrlFor(project.slug) }, sandbox: handle ? "running" : "sleeping" };
  });

  app.delete<{ Params: { id: string } }>("/:id", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    await sandboxes.release(project.id, project.slug, { snapshot: false });
    await fs.rm(ws.workspaceDir(project.id), { recursive: true, force: true });
    await db.delete(schema.projects).where(eq(schema.projects.id, project.id));
    return { ok: true };
  });

  // ---------- files ----------
  app.get<{ Params: { id: string } }>("/:id/files", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    return { files: await ws.listFiles(ws.workspaceDir(project.id)) };
  });

  app.get<{ Params: { id: string }; Querystring: { path: string } }>("/:id/files/content", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    if (!req.query.path) throw badRequest("path is required");
    return { path: req.query.path, content: await ws.readFile(ws.workspaceDir(project.id), req.query.path) };
  });

  app.put<{ Params: { id: string } }>("/:id/files", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const body = z.object({ path: z.string().min(1), content: z.string() }).parse(req.body);
    const dir = ws.workspaceDir(project.id);
    await ws.writeFile(dir, body.path, body.content);
    await sandboxes.syncFile(project.id, body.path, body.content);
    const oid = await commitAll(dir, `Manual edit: ${body.path}`);
    return { ok: true, checkpoint: oid };
  });

  // ---------- chat history ----------
  app.get<{ Params: { id: string } }>("/:id/messages", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const rows = await db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.projectId, project.id))
      .orderBy(schema.messages.createdAt);
    return { messages: rows };
  });

  // ---------- checkpoints ----------
  app.get<{ Params: { id: string } }>("/:id/checkpoints", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    return { checkpoints: await listCheckpoints(ws.workspaceDir(project.id)) };
  });

  app.post<{ Params: { id: string; oid: string } }>("/:id/checkpoints/:oid/restore", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    if (!/^[0-9a-f]{40}$/.test(req.params.oid)) throw badRequest("Invalid checkpoint id");
    const dir = ws.workspaceDir(project.id);
    const result = await restoreCheckpoint(dir, req.params.oid);
    for (const f of result.written) {
      const content = await ws.readFileOrNull(dir, f);
      if (content !== null) await sandboxes.syncFile(project.id, f, content);
    }
    for (const f of result.removed) await sandboxes.removeFile(project.id, f);
    return result;
  });

  // ---------- sandbox / preview ----------
  app.post<{ Params: { id: string } }>("/:id/sandbox/wake", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    await sandboxes.ensure(project.id, project.slug);
    return { previewUrl: previewUrlFor(project.slug) };
  });

  app.post<{ Params: { id: string } }>(
    "/:id/runtime-errors",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (req) => {
      const project = await getOwnedProject(req.user.sub, req.params.id);
      const body = z.object({ message: z.string().min(1).max(4000), source: z.string().max(500).optional() }).parse(req.body);
      await recordRuntimeError(project.id, body.source ? `${body.message} (${body.source})` : body.message);
      return { ok: true };
    },
  );

  // ---------- deploy & export ----------
  app.get<{ Params: { id: string } }>("/:id/deployments", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const rows = await db
      .select()
      .from(schema.deployments)
      .where(eq(schema.deployments.projectId, project.id))
      .orderBy(desc(schema.deployments.createdAt));
    return { deployments: rows };
  });

  app.post<{ Params: { id: string } }>("/:id/deploy", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const body = z.object({ provider: z.literal("vercel"), token: z.string().optional() }).parse(req.body);
    const files = await ws.readAllFiles(ws.workspaceDir(project.id));
    const [deployment] = await db
      .insert(schema.deployments)
      .values({ projectId: project.id, provider: body.provider, status: "building" })
      .returning();

    // Fire-and-track: the client polls GET /deployments for the final status.
    void (async () => {
      try {
        const created = await deployToVercel({ name: `appforge-${project.slug}`, files, token: body.token });
        await db.update(schema.deployments).set({ externalId: created.id }).where(eq(schema.deployments.id, deployment!.id));
        const final = await waitForVercel(created.id, body.token);
        const url = `https://${final.url}`;
        const ready = final.readyState === "READY";
        await db
          .update(schema.deployments)
          .set({ status: ready ? "ready" : "error", url, error: ready ? null : `Vercel state: ${final.readyState}` })
          .where(eq(schema.deployments.id, deployment!.id));
        if (ready) await db.update(schema.projects).set({ deployedUrl: url }).where(eq(schema.projects.id, project.id));
      } catch (err) {
        await db
          .update(schema.deployments)
          .set({ status: "error", error: err instanceof Error ? err.message : String(err) })
          .where(eq(schema.deployments.id, deployment!.id));
      }
    })();
    return { deployment };
  });

  app.post<{ Params: { id: string } }>("/:id/export/github", async (req) => {
    const project = await getOwnedProject(req.user.sub, req.params.id);
    const body = z
      .object({
        token: z.string().min(10),
        repoName: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
        private: z.boolean().default(true),
      })
      .parse(req.body);
    const files = await ws.readAllFiles(ws.workspaceDir(project.id));
    return exportToGitHub({ token: body.token, repoName: body.repoName, isPrivate: body.private, files });
  });
}
