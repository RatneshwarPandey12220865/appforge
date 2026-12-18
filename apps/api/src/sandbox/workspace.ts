import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../config";

const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", ".vite", ".cache"]);
const MAX_FILE_BYTES = 512 * 1024;

export const workspacesRoot = path.resolve(env.WORKSPACES_DIR);
export const templatesRoot = path.resolve(env.TEMPLATES_DIR);

export function workspaceDir(projectId: string): string {
  return path.join(workspacesRoot, projectId);
}

/**
 * Resolve a model- or user-supplied relative path inside a workspace.
 * Rejects absolute paths, `..` escapes and writes into ignored directories.
 */
export function resolveSafe(root: string, relPath: string): string {
  const cleaned = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const target = path.resolve(root, cleaned);
  const relative = path.relative(root, target);
  if (
    relative === "" ||
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Path escapes the project root: ${relPath}`);
  }
  const first = relative.split(path.sep)[0];
  if (first && IGNORED_DIRS.has(first)) {
    throw new Error(`Writing into ${first}/ is not allowed`);
  }
  return target;
}

export function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

export async function listFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        await walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        out.push(toPosix(path.relative(root, path.join(dir, entry.name))));
      }
    }
  }
  await walk(root);
  return out.sort();
}

export async function readFile(root: string, relPath: string): Promise<string> {
  const abs = resolveSafe(root, relPath);
  const stat = await fs.stat(abs);
  if (stat.size > MAX_FILE_BYTES) throw new Error(`File too large to read (${stat.size} bytes)`);
  return fs.readFile(abs, "utf8");
}

export async function readFileOrNull(root: string, relPath: string): Promise<string | null> {
  try {
    return await readFile(root, relPath);
  } catch {
    return null;
  }
}

export async function writeFile(root: string, relPath: string, content: string): Promise<string> {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error("File content too large");
  const abs = resolveSafe(root, relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, "utf8");
  return abs;
}

export async function deleteFile(root: string, relPath: string): Promise<void> {
  const abs = resolveSafe(root, relPath);
  await fs.rm(abs, { force: true });
}

/** Copy a template directory into a fresh workspace. */
export async function scaffoldFromTemplate(projectId: string, template: string): Promise<string> {
  const src = path.join(templatesRoot, template);
  const dest = workspaceDir(projectId);
  await fs.mkdir(dest, { recursive: true });
  await fs.cp(src, dest, {
    recursive: true,
    filter: (p) => !p.split(path.sep).some((seg) => IGNORED_DIRS.has(seg)),
  });
  return dest;
}

export async function readAllFiles(root: string): Promise<Record<string, string>> {
  const files = await listFiles(root);
  const result: Record<string, string> = {};
  for (const f of files) {
    const content = await readFileOrNull(root, f);
    if (content !== null) result[f] = content;
  }
  return result;
}
