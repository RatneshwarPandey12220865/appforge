import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import git from "isomorphic-git";
import { listFiles, resolveSafe } from "../sandbox/workspace";

/**
 * Every AI change (and every manual save) becomes a git commit inside the
 * project workspace, so users can roll back to any checkpoint. Restores are
 * non-destructive: they write the old tree and create a *new* commit.
 */
const AUTHOR = { name: "AppForge", email: "agent@appforge.local" };

export interface Checkpoint {
  oid: string;
  message: string;
  timestamp: number;
}

export async function initRepo(dir: string) {
  await git.init({ fs, dir, defaultBranch: "main" });
}

export async function commitAll(dir: string, message: string): Promise<string | null> {
  const matrix = await git.statusMatrix({ fs, dir });
  let changed = 0;
  for (const [filepath, head, workdir, stage] of matrix) {
    if (head === 1 && workdir === 1 && stage === 1) continue; // unchanged
    changed++;
    if (workdir === 0) await git.remove({ fs, dir, filepath });
    else await git.add({ fs, dir, filepath });
  }
  if (changed === 0) return null;
  return git.commit({ fs, dir, message, author: AUTHOR });
}

export async function listCheckpoints(dir: string, depth = 50): Promise<Checkpoint[]> {
  try {
    const commits = await git.log({ fs, dir, depth });
    return commits.map((c) => ({
      oid: c.oid,
      message: c.commit.message.trim(),
      timestamp: c.commit.author.timestamp * 1000,
    }));
  } catch {
    return [];
  }
}

export async function headOid(dir: string): Promise<string | null> {
  try {
    return await git.resolveRef({ fs, dir, ref: "HEAD" });
  } catch {
    return null;
  }
}

export async function filesAtCommit(dir: string, oid: string): Promise<Record<string, string>> {
  const paths = await git.listFiles({ fs, dir, ref: oid });
  const out: Record<string, string> = {};
  for (const filepath of paths) {
    const { blob } = await git.readBlob({ fs, dir, oid, filepath });
    out[filepath] = Buffer.from(blob).toString("utf8");
  }
  return out;
}

/** Restore the working tree to `oid` and record it as a new checkpoint. */
export async function restoreCheckpoint(
  dir: string,
  oid: string,
): Promise<{ oid: string | null; written: string[]; removed: string[] }> {
  const target = await filesAtCommit(dir, oid);
  const current = await listFiles(dir);
  const removed: string[] = [];
  for (const f of current) {
    if (!(f in target)) {
      await fsp.rm(resolveSafe(dir, f), { force: true });
      removed.push(f);
    }
  }
  const written: string[] = [];
  for (const [f, content] of Object.entries(target)) {
    const abs = path.join(dir, f);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, content, "utf8");
    written.push(f);
  }
  const newOid = await commitAll(dir, `Restore checkpoint ${oid.slice(0, 7)}`);
  return { oid: newOid, written, removed };
}
