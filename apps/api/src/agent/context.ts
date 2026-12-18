import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../config";
import { listFiles, readFileOrNull } from "../sandbox/workspace";

/**
 * Context-window strategy: instead of sending the whole repo, send the file
 * tree plus the files most likely to matter for this request, within a fixed
 * character budget. The agent can read anything else with read_file.
 */
const ALWAYS = ["package.json", "src/App.tsx", "src/main.tsx"];
const TEXT_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".css", ".json", ".html", ".md"]);
const SKIP = new Set(["package-lock.json", "pnpm-lock.yaml"]);

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
}

export async function selectRelevantFiles(dir: string, prompt: string, files: string[]): Promise<string[]> {
  const terms = new Set(tokenize(prompt));
  const mtimes = new Map<string, number>();
  await Promise.all(
    files.map(async (f) => {
      try {
        mtimes.set(f, (await fs.stat(path.join(dir, f))).mtimeMs);
      } catch {
        mtimes.set(f, 0);
      }
    }),
  );
  const recent = [...files].sort((a, b) => (mtimes.get(b) ?? 0) - (mtimes.get(a) ?? 0)).slice(0, 6);

  const scored = files
    .filter((f) => TEXT_EXT.has(path.extname(f)) && !SKIP.has(path.basename(f)))
    .map((f) => {
      let score = 0;
      if (ALWAYS.includes(f)) score += 100;
      const nameTokens = tokenize(f);
      for (const t of nameTokens) if (terms.has(t)) score += 10;
      if (recent.includes(f)) score += 4;
      if (f.startsWith("src/")) score += 1;
      return { f, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.map((x) => x.f);
}

export async function buildProjectContext(dir: string, prompt: string): Promise<string> {
  const files = await listFiles(dir);
  const ranked = await selectRelevantFiles(dir, prompt, files);
  let budget = env.AGENT_CONTEXT_CHAR_BUDGET;
  const included: string[] = [];
  const parts: string[] = [];
  for (const f of ranked) {
    const content = await readFileOrNull(dir, f);
    if (content === null) continue;
    if (content.length > budget) continue;
    budget -= content.length;
    included.push(f);
    parts.push(`<file path="${f}">\n${content}\n</file>`);
    if (budget < 2_000) break;
  }
  const tree = files.map((f) => (included.includes(f) ? `${f}  (included below)` : f)).join("\n");
  return `<project_files>\n${tree}\n</project_files>\n\n<file_contents>\n${parts.join("\n\n")}\n</file_contents>`;
}
