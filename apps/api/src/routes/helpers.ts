import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { notFound } from "../lib/errors";

export async function getOwnedProject(userId: string, projectId: string) {
  const [project] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), eq(schema.projects.userId, userId)));
  if (!project) throw notFound("Project");
  return project;
}

export async function getOwnedRun(userId: string, runId: string) {
  const [run] = await db
    .select()
    .from(schema.runs)
    .where(and(eq(schema.runs.id, runId), eq(schema.runs.userId, userId)));
  if (!run) throw notFound("Run");
  return run;
}
