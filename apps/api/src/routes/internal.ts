import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../config";
import { db, schema } from "../db/client";
import { HttpError, notFound } from "../lib/errors";
import { sandboxes } from "../sandbox/manager";

function tokenOk(header: string | string[] | undefined) {
  const given = Buffer.from(Array.isArray(header) ? header[0] ?? "" : header ?? "");
  const expected = Buffer.from(env.INTERNAL_TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Service-to-service endpoints (preview gateway). Never expose publicly. */
export async function internalRoutes(app: FastifyInstance) {
  app.addHook("preHandler", async (req) => {
    if (!tokenOk(req.headers["x-internal-token"])) throw new HttpError(401, "Unauthorized");
  });

  app.post("/sandboxes/wake", async (req) => {
    const { slug } = z.object({ slug: z.string().regex(/^[a-z0-9]{6,32}$/) }).parse(req.body);
    const [project] = await db.select().from(schema.projects).where(eq(schema.projects.slug, slug));
    if (!project) throw notFound("Project");
    const handle = await sandboxes.ensure(project.id, project.slug);
    return { target: handle.target, projectId: project.id };
  });
}
