import { env } from "../config";
import { redis } from "../lib/redis";
import { DockerDriver } from "./drivers/docker";
import { LocalDriver } from "./drivers/local";
import { restoreWorkspaceIfMissing, snapshotWorkspace } from "./snapshot";
import type { ExecOptions, ExecResult, SandboxDriver, SandboxHandle } from "./types";
import { workspaceDir } from "./workspace";

/**
 * Redis layout (shared by API, worker and preview gateway):
 *   sandbox:pool            LIST  warm, unassigned handles (JSON)
 *   sandbox:registry        HASH  projectId -> handle JSON
 *   sandbox:activity        ZSET  projectId -> last activity (ms)
 *   sandbox:lock:<project>  STRING short lock while a sandbox is being bound
 *   preview:<slug>          STRING {target, projectId} used by the gateway
 */
const POOL_KEY = "sandbox:pool";
const REGISTRY_KEY = "sandbox:registry";
const ACTIVITY_KEY = "sandbox:activity";
const lockKey = (projectId: string) => `sandbox:lock:${projectId}`;
export const previewKey = (slug: string) => `preview:${slug}`;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export class SandboxManager {
  constructor(private driver: SandboxDriver) {}

  get driverName() {
    return this.driver.name;
  }

  async getHandle(projectId: string): Promise<SandboxHandle | null> {
    const raw = await redis.hget(REGISTRY_KEY, projectId);
    return raw ? (JSON.parse(raw) as SandboxHandle) : null;
  }

  async touch(projectId: string) {
    await redis.zadd(ACTIVITY_KEY, Date.now(), projectId);
  }

  /**
   * Return a running sandbox for the project, binding one from the warm pool
   * (or booting a fresh one) when needed. Safe to call concurrently from many
   * processes thanks to a per-project Redis lock.
   */
  async ensure(projectId: string, slug: string): Promise<SandboxHandle> {
    const existing = await this.getHandle(projectId);
    if (existing && (await this.driver.isAlive(existing))) {
      await this.touch(projectId);
      return existing;
    }

    // Acquire per-project lock (another process may be binding right now).
    for (let i = 0; i < 120; i++) {
      const ok = await redis.set(lockKey(projectId), "1", "PX", 120_000, "NX");
      if (ok) break;
      await sleep(500);
      const h = await this.getHandle(projectId);
      if (h && (await this.driver.isAlive(h))) return h;
    }

    try {
      await restoreWorkspaceIfMissing(projectId);
      const warm = await this.takeFromPool();
      const booted = warm ?? (await this.driver.boot());
      const bound = await this.driver.assign(booted, projectId, workspaceDir(projectId));
      await redis
        .multi()
        .hset(REGISTRY_KEY, projectId, JSON.stringify(bound))
        .zadd(ACTIVITY_KEY, Date.now(), projectId)
        .set(previewKey(slug), JSON.stringify({ target: bound.target, projectId }))
        .exec();
      // Refill the pool in the background so the next project starts instantly.
      void this.fillPool().catch(() => undefined);
      return bound;
    } finally {
      await redis.del(lockKey(projectId));
    }
  }

  private async takeFromPool(): Promise<SandboxHandle | null> {
    // Pool only makes sense for container drivers.
    if (this.driver.name !== "docker") return null;
    for (;;) {
      const raw = await redis.lpop(POOL_KEY);
      if (!raw) return null;
      const handle = JSON.parse(raw) as SandboxHandle;
      if (await this.driver.isAlive(handle)) return handle;
    }
  }

  /** Keep WARM_POOL_SIZE pre-booted containers ready. */
  async fillPool(): Promise<number> {
    if (this.driver.name !== "docker") return 0;
    let added = 0;
    while ((await redis.llen(POOL_KEY)) < env.WARM_POOL_SIZE) {
      const handle = await this.driver.boot();
      await redis.rpush(POOL_KEY, JSON.stringify(handle));
      added++;
    }
    return added;
  }

  async syncFile(projectId: string, relPath: string, content: string) {
    const handle = await this.getHandle(projectId);
    if (handle) await this.driver.syncFile(handle, relPath, content);
  }

  async removeFile(projectId: string, relPath: string) {
    const handle = await this.getHandle(projectId);
    if (handle) await this.driver.removeFile(handle, relPath);
  }

  async exec(projectId: string, slug: string, command: string, opts?: ExecOptions): Promise<ExecResult> {
    const handle = await this.ensure(projectId, slug);
    await this.touch(projectId);
    return this.driver.exec(handle, command, opts);
  }

  async devServerLogs(projectId: string, tail?: number): Promise<string> {
    const handle = await this.getHandle(projectId);
    return handle ? this.driver.devServerLogs(handle, tail) : "";
  }

  /** Restart the dev server (e.g. after package.json changes). */
  async restart(projectId: string, slug: string) {
    await this.release(projectId, slug, { snapshot: false });
    return this.ensure(projectId, slug);
  }

  async release(projectId: string, slug: string | null, opts = { snapshot: true }) {
    const handle = await this.getHandle(projectId);
    if (opts.snapshot) await snapshotWorkspace(projectId).catch(() => false);
    if (handle) await this.driver.destroy(handle);
    const tx = redis.multi().hdel(REGISTRY_KEY, projectId).zrem(ACTIVITY_KEY, projectId);
    if (slug) tx.del(previewKey(slug));
    await tx.exec();
  }

  /** Shut down sandboxes idle for longer than SANDBOX_IDLE_MINUTES. */
  async reapIdle(resolveSlug: (projectId: string) => Promise<string | null>): Promise<string[]> {
    const cutoff = Date.now() - env.SANDBOX_IDLE_MINUTES * 60_000;
    const idle = await redis.zrangebyscore(ACTIVITY_KEY, 0, cutoff);
    for (const projectId of idle) {
      await this.release(projectId, await resolveSlug(projectId));
    }
    return idle;
  }
}

export const sandboxes = new SandboxManager(
  env.SANDBOX_DRIVER === "docker" ? new DockerDriver() : new LocalDriver(),
);
