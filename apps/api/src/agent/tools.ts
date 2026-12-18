import type Anthropic from "@anthropic-ai/sdk";
import { createTwoFilesPatch } from "diff";
import { z } from "zod";
import { env } from "../config";
import { redis } from "../lib/redis";
import type { RunEvent } from "../realtime/events";
import { sandboxes } from "../sandbox/manager";
import * as ws from "../sandbox/workspace";
import { searchDocs } from "./docs";

export interface ToolContext {
  projectId: string;
  slug: string;
  dir: string;
  emit: (e: RunEvent) => Promise<void>;
}

const schemas = {
  write_file: z.object({ path: z.string().min(1), content: z.string() }),
  read_file: z.object({ path: z.string().min(1) }),
  delete_file: z.object({ path: z.string().min(1) }),
  list_files: z.object({}).passthrough(),
  run_command: z.object({ command: z.string().min(1).max(500) }),
  get_build_errors: z.object({}).passthrough(),
  search_docs: z.object({ query: z.string().min(1) }),
} as const;

type ToolName = keyof typeof schemas;

export const TOOL_DEFINITIONS: Anthropic.Beta.Messages.BetaTool[] = [
  {
    name: "list_files",
    description: "List every file in the project (node_modules and build output excluded).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "read_file",
    description: "Read the full contents of a project file. Paths are relative to the project root, e.g. src/App.tsx.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "Relative file path" } },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description:
      "Create or overwrite a file with its COMPLETE new contents. Parent folders are created automatically. Never write partial files or placeholders.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Relative file path, e.g. src/components/Sidebar.tsx" },
        content: { type: "string", description: "Full file contents" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "delete_file",
    description: "Delete a project file.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "run_command",
    description:
      "Run a shell command in the project root inside the sandbox (for example `npm install dayjs`). Times out after 3 minutes. Do not start the dev server: it is already running.",
    input_schema: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
    },
  },
  {
    name: "get_build_errors",
    description:
      "Type-check the project and collect dev-server and browser runtime errors. Returns 'No errors' when the build is clean.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "search_docs",
    description: "Search version-matched docs and examples for the pre-installed libraries (react-router, recharts, zustand, tailwind, lucide, date-fns).",
    input_schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
];

/** In the local (non-isolated) driver only well-known dev tools may run. */
const LOCAL_ALLOWED_BINARIES = new Set(["npm", "npx", "node", "ls", "cat", "echo", "pwd", "mkdir", "mv", "cp", "grep"]);
const DENY_PATTERNS = [/\brm\s+-rf\s+\/(\s|$)/, /curl[^|]*\|\s*(ba)?sh/, /wget[^|]*\|\s*(ba)?sh/, /\bsudo\b/, /\bdev\s+server\b/];

function checkCommand(command: string): string | null {
  if (DENY_PATTERNS.some((p) => p.test(command))) return "This command is not allowed in the sandbox.";
  if (/\b(vite|npm\s+run\s+dev|npm\s+start)\b/.test(command) && !/vite\s+build/.test(command)) {
    return "The dev server is already running; do not start it again.";
  }
  if (sandboxes.driverName === "local") {
    const segments = command.split(/&&|\|\||;|\|/).map((s) => s.trim().split(/\s+/)[0] ?? "");
    const bad = segments.find((bin) => bin && !LOCAL_ALLOWED_BINARIES.has(bin));
    if (bad) return `'${bad}' is not allowed in local sandbox mode. Allowed: ${[...LOCAL_ALLOWED_BINARIES].join(", ")}`;
  }
  return null;
}

const runtimeErrorsKey = (projectId: string) => `runtime-errors:${projectId}`;

export async function recordRuntimeError(projectId: string, message: string) {
  await redis.multi().lpush(runtimeErrorsKey(projectId), message.slice(0, 2_000)).ltrim(runtimeErrorsKey(projectId), 0, 19).expire(runtimeErrorsKey(projectId), 3600).exec();
}

/**
 * Collect everything that indicates a broken app: TypeScript errors, Vite
 * compile errors from the dev-server log, and runtime errors reported by the
 * preview iframe. Returns null when the project is healthy.
 */
export async function collectBuildErrors(ctx: ToolContext): Promise<string | null> {
  const sections: string[] = [];
  const tsc = await sandboxes.exec(ctx.projectId, ctx.slug, "npx tsc --noEmit -p tsconfig.json --pretty false", {
    timeoutMs: 120_000,
  });
  if (tsc.exitCode !== 0) {
    const lines = tsc.output.split(/\r?\n/).filter((l) => /error TS\d+/.test(l)).slice(0, 40);
    sections.push(`TypeScript:\n${lines.join("\n") || tsc.output.slice(-3000)}`);
  }
  const devLog = await sandboxes.devServerLogs(ctx.projectId, 120);
  const devErrors = devLog
    .split(/\r?\n/)
    .filter((l) => /(\[vite\].*error|Internal server error|Failed to resolve import|SyntaxError|Pre-transform error)/i.test(l))
    .slice(-15);
  if (devErrors.length) sections.push(`Dev server:\n${devErrors.join("\n")}`);

  const runtime = await redis.lrange(runtimeErrorsKey(ctx.projectId), 0, 9);
  if (runtime.length) {
    sections.push(`Browser runtime errors:\n${[...new Set(runtime)].join("\n")}`);
    await redis.del(runtimeErrorsKey(ctx.projectId));
  }
  return sections.length ? sections.join("\n\n") : null;
}

function summarizeInput(name: ToolName, input: Record<string, unknown>): string {
  switch (name) {
    case "write_file":
    case "read_file":
    case "delete_file":
      return String(input.path ?? "");
    case "run_command":
      return String(input.command ?? "");
    case "search_docs":
      return String(input.query ?? "");
    default:
      return "";
  }
}

export async function executeTool(
  block: Anthropic.Beta.Messages.BetaToolUseBlock,
  ctx: ToolContext,
): Promise<Anthropic.Beta.Messages.BetaToolResultBlockParam> {
  const name = block.name as ToolName;
  const schema = schemas[name];
  const fail = async (message: string): Promise<Anthropic.Beta.Messages.BetaToolResultBlockParam> => {
    await ctx.emit({ type: "tool_result", id: block.id, name, ok: false, summary: message.slice(0, 300) });
    return { type: "tool_result", tool_use_id: block.id, is_error: true, content: message };
  };
  if (!schema) return fail(`Unknown tool: ${block.name}`);

  // Eager input streaming means the server no longer validates inputs: validate here.
  const parsed = schema.safeParse(block.input);
  if (!parsed.success) {
    return fail(`INVALID_INPUT: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const input = parsed.data as Record<string, unknown>;
  await ctx.emit({ type: "tool_call", id: block.id, name, summary: summarizeInput(name, input) });

  try {
    let content: string;
    switch (name) {
      case "list_files": {
        content = (await ws.listFiles(ctx.dir)).join("\n");
        break;
      }
      case "read_file": {
        content = await ws.readFile(ctx.dir, String(input.path));
        break;
      }
      case "write_file": {
        const rel = String(input.path).replace(/\\/g, "/").replace(/^\/+/, "");
        const next = String(input.content);
        const prev = (await ws.readFileOrNull(ctx.dir, rel)) ?? "";
        await ws.writeFile(ctx.dir, rel, next);
        await sandboxes.syncFile(ctx.projectId, rel, next);
        const diff = createTwoFilesPatch(`a/${rel}`, `b/${rel}`, prev, next, "", "", { context: 2 });
        await ctx.emit({ type: "file", action: "write", path: rel, diff: diff.slice(0, 20_000) });
        content = `Wrote ${rel} (${next.split("\n").length} lines)`;
        break;
      }
      case "delete_file": {
        const rel = String(input.path);
        await ws.deleteFile(ctx.dir, rel);
        await sandboxes.removeFile(ctx.projectId, rel);
        await ctx.emit({ type: "file", action: "delete", path: rel });
        content = `Deleted ${rel}`;
        break;
      }
      case "run_command": {
        const command = String(input.command);
        const denied = checkCommand(command);
        if (denied) return fail(denied);
        await ctx.emit({ type: "terminal", data: `\r\n$ ${command}\r\n` });
        const res = await sandboxes.exec(ctx.projectId, ctx.slug, command, {
          timeoutMs: 180_000,
          onData: (chunk) => void ctx.emit({ type: "terminal", data: chunk.replace(/\n/g, "\r\n") }),
        });
        // Mirror package.json/lockfile changes made inside a container back to the host workspace.
        if (/npm\s+(i|install|uninstall|remove)\b/.test(command) && sandboxes.driverName === "docker") {
          for (const f of ["package.json", "package-lock.json"]) {
            const cat = await sandboxes.exec(ctx.projectId, ctx.slug, `cat ${f}`, { timeoutMs: 10_000 });
            if (cat.exitCode === 0) await ws.writeFile(ctx.dir, f, cat.output);
          }
        }
        const tail = res.output.slice(-6_000);
        content = `exit code ${res.exitCode}${res.timedOut ? " (timed out)" : ""}\n${tail}`;
        if (res.exitCode !== 0) return fail(content);
        break;
      }
      case "get_build_errors": {
        content = (await collectBuildErrors(ctx)) ?? "No errors";
        break;
      }
      case "search_docs": {
        content = searchDocs(String(input.query));
        break;
      }
    }
    await ctx.emit({ type: "tool_result", id: block.id, name, ok: true, summary: content.slice(0, 200) });
    return { type: "tool_result", tool_use_id: block.id, content };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

export const TOOL_LIMITS = { maxFileBytes: 512 * 1024, contextBudget: env.AGENT_CONTEXT_CHAR_BUDGET };
