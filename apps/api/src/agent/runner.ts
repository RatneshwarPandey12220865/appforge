import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, inArray } from "drizzle-orm";
import { creditsForUsage, chargeCredits } from "../billing/credits";
import { env, previewUrlFor } from "../config";
import { db, schema } from "../db/client";
import { redis } from "../lib/redis";
import { emitRunEvent, type RunEvent } from "../realtime/events";
import { sandboxes } from "../sandbox/manager";
import { restoreWorkspaceIfMissing } from "../sandbox/snapshot";
import { workspaceDir } from "../sandbox/workspace";
import { commitAll } from "../versioning/git";
import { buildProjectContext } from "./context";
import { buildHealPrompt, SYSTEM_PROMPT } from "./prompts";
import { collectBuildErrors, executeTool, TOOL_DEFINITIONS, type ToolContext } from "./tools";

const anthropic = new Anthropic();

export const cancelKey = (runId: string) => `run:${runId}:cancel`;

export async function requestCancel(runId: string) {
  await redis.set(cancelKey(runId), "1", "EX", 3600);
}

async function isCancelled(runId: string) {
  return (await redis.get(cancelKey(runId))) === "1";
}

/** Earlier turns are replayed as plain text (not full tool transcripts) to keep context small. */
async function loadHistory(projectId: string, excludeRunId: string): Promise<Anthropic.Beta.Messages.BetaMessageParam[]> {
  const rows = await db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.projectId, projectId), inArray(schema.messages.role, ["user", "assistant"])))
    .orderBy(desc(schema.messages.createdAt))
    .limit(12);
  const history: Anthropic.Beta.Messages.BetaMessageParam[] = [];
  for (const row of rows.reverse()) {
    if (row.runId === excludeRunId) continue;
    const role = row.role as "user" | "assistant";
    const last = history[history.length - 1];
    if (last && last.role === role) last.content = `${last.content as string}\n\n${row.content}`;
    else history.push({ role, content: row.content });
  }
  // The conversation must start with a user turn and alternate.
  while (history[0] && history[0].role !== "user") history.shift();
  if (history.length && history[history.length - 1]!.role === "user") history.pop();
  return history;
}

function textOf(message: Anthropic.Beta.Messages.BetaMessage): string {
  return message.content
    .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

/**
 * Execute one agent run end to end. Called by the BullMQ worker; safe to
 * retry because all state lives in Postgres, Redis and the git workspace.
 */
export async function executeRun(runId: string, attempt: number): Promise<void> {
  const [row] = await db
    .select({ run: schema.runs, project: schema.projects, user: schema.users })
    .from(schema.runs)
    .innerJoin(schema.projects, eq(schema.runs.projectId, schema.projects.id))
    .innerJoin(schema.users, eq(schema.runs.userId, schema.users.id))
    .where(eq(schema.runs.id, runId));
  if (!row) return;
  const { run, project, user } = row;
  if (["succeeded", "failed", "cancelled"].includes(run.status)) return;

  const emit = (e: RunEvent) => emitRunEvent(runId, e);
  const finish = async (status: "succeeded" | "failed" | "cancelled", error?: string) => {
    await db
      .update(schema.runs)
      .set({ status, error: error ?? null, finishedAt: new Date() })
      .where(eq(schema.runs.id, runId));
    if (error) await emit({ type: "error", message: error });
    await emit({ type: "status", status });
    await emit({ type: "done", status });
  };

  await db.update(schema.runs).set({ status: "running", startedAt: new Date() }).where(eq(schema.runs.id, runId));
  await emit({ type: "status", status: "running" });

  const dir = workspaceDir(project.id);
  await restoreWorkspaceIfMissing(project.id);

  try {
    await sandboxes.ensure(project.id, project.slug);
    await emit({ type: "preview", url: previewUrlFor(project.slug) });
  } catch (err) {
    await finish("failed", `Could not start sandbox: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  const ctx: ToolContext = { projectId: project.id, slug: project.slug, dir, emit };
  const history = await loadHistory(project.id, runId);
  const projectContext = await buildProjectContext(dir, run.prompt);
  const resumeNote =
    attempt > 1
      ? "\n\nNote: a previous attempt at this request was interrupted. Inspect the current files and continue from where they are."
      : "";

  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [
    ...history,
    { role: "user", content: `${projectContext}\n\n<request>\n${run.prompt}\n</request>${resumeNote}` },
  ];

  let healAttempts = 0;
  let finalText = "";
  let totals = { input: 0, output: 0, cacheRead: 0, credits: 0 };
  let jsonRetries = 0;

  try {
    for (let iteration = 0; iteration < env.AGENT_MAX_ITERATIONS; iteration++) {
      if (await isCancelled(runId)) {
        await finish("cancelled");
        return;
      }

      const stream = anthropic.beta.messages.stream({
        model: env.ANTHROPIC_MODEL,
        max_tokens: 64000,
        system: SYSTEM_PROMPT,
        tools: TOOL_DEFINITIONS,
        messages,
        thinking: { type: "adaptive" },
        output_config: { effort: env.AGENT_EFFORT },
        // Auto-cache the growing prefix (tools + system + conversation so far).
        cache_control: { type: "ephemeral" },
        // If a safety classifier declines, the API re-runs the turn on a fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      stream.on("text", (delta) => void emit({ type: "token", text: delta }));

      let message: Anthropic.Beta.Messages.BetaMessage;
      try {
        message = await stream.finalMessage();
        jsonRetries = 0;
      } catch (err) {
        // Unparseable streamed tool input or a dropped connection: re-issue the turn.
        if (err instanceof Anthropic.APIError || jsonRetries++ >= 2) throw err;
        continue;
      }

      // ---- metering ----
      const credits = creditsForUsage(env.ANTHROPIC_MODEL, message.usage);
      totals = {
        input: totals.input + message.usage.input_tokens,
        output: totals.output + message.usage.output_tokens,
        cacheRead: totals.cacheRead + (message.usage.cache_read_input_tokens ?? 0),
        credits: totals.credits + credits,
      };
      const charge = await chargeCredits(user.id, credits, "Agent run usage", runId);
      await db
        .update(schema.runs)
        .set({
          inputTokens: totals.input,
          outputTokens: totals.output,
          cacheReadTokens: totals.cacheRead,
          creditsUsed: totals.credits,
        })
        .where(eq(schema.runs.id, runId));
      await emit({ type: "usage", creditsUsed: totals.credits, balance: charge.balance });

      const text = textOf(message);
      if (text) finalText = text;

      if (message.stop_reason === "refusal") {
        await finish("failed", "The model declined this request.");
        return;
      }
      if (!charge.ok) {
        await commitAll(dir, `AI (partial, out of credits): ${run.prompt.slice(0, 60)}`);
        await finish("failed", "You ran out of credits. Top up to keep building.");
        return;
      }
      if (message.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: message.content });
        continue;
      }

      const toolUses = message.content.filter((b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use");

      if (toolUses.length === 0) {
        // The agent thinks it is done: verify, and feed errors back (self-healing loop).
        const errors = await collectBuildErrors(ctx);
        if (errors && healAttempts < env.AGENT_MAX_HEAL_ATTEMPTS) {
          healAttempts++;
          await db.update(schema.runs).set({ healAttempts }).where(eq(schema.runs.id, runId));
          await emit({ type: "heal", attempt: healAttempts, errors: errors.slice(0, 4000) });
          messages.push({ role: "assistant", content: message.content });
          messages.push({
            role: "user",
            content: buildHealPrompt(errors, healAttempts, env.AGENT_MAX_HEAL_ATTEMPTS),
          });
          continue;
        }
        break;
      }

      messages.push({ role: "assistant", content: message.content });

      // A tool input cut off at max_tokens may parse as a valid partial object: never run it.
      if (message.stop_reason === "max_tokens") {
        messages.push({
          role: "user",
          content: toolUses.map((t) => ({
            type: "tool_result" as const,
            tool_use_id: t.id,
            is_error: true,
            content: "Your output was truncated (max_tokens). Split large files into smaller components and retry.",
          })),
        });
        continue;
      }

      // Run tools sequentially: file writes and commands may depend on each other.
      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const block of toolUses) results.push(await executeTool(block, ctx));
      messages.push({ role: "user", content: results });
    }

    const oid = await commitAll(dir, `AI: ${run.prompt.replace(/\s+/g, " ").slice(0, 72)}`);
    if (oid) {
      await db.update(schema.runs).set({ checkpointOid: oid }).where(eq(schema.runs.id, runId));
      await emit({ type: "checkpoint", oid, message: run.prompt.slice(0, 72) });
    }
    if (finalText) {
      await db.insert(schema.messages).values({ projectId: project.id, runId, role: "assistant", content: finalText });
      await emit({ type: "assistant_message", text: finalText });
    }
    await db.update(schema.projects).set({ updatedAt: new Date() }).where(eq(schema.projects.id, project.id));
    await finish("succeeded");
  } catch (err) {
    let message = err instanceof Error ? err.message : String(err);
    if (err instanceof Anthropic.RateLimitError) message = "The AI provider is rate limiting requests. Please retry shortly.";
    else if (err instanceof Anthropic.AuthenticationError) message = "AI provider credentials are not configured on the server.";
    else if (err instanceof Anthropic.APIError) message = `AI provider error (${err.status}): ${err.message}`;
    await commitAll(dir, `AI (failed run): ${run.prompt.slice(0, 60)}`).catch(() => null);
    await finish("failed", message);
  }
}
