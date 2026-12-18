import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { ExecOptions, ExecResult, SandboxDriver, SandboxHandle } from "../types";
import { resolveSafe } from "../workspace";

/**
 * Local driver — runs each project as child processes on the host.
 * Great for development on a laptop; provides NO isolation, never use it for
 * untrusted users. The host workspace directory *is* the runtime directory,
 * so file syncs are no-ops.
 */
const LOG_DIR = path.join(os.tmpdir(), "appforge-sandboxes");

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function killTree(pid: number) {
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-pid, "SIGTERM");
    }
  } catch {
    /* already gone */
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export class LocalDriver implements SandboxDriver {
  readonly name = "local" as const;

  async boot(): Promise<SandboxHandle> {
    const port = await freePort();
    return {
      id: `local-${port}-${Date.now()}`,
      driver: "local",
      target: `http://127.0.0.1:${port}`,
      projectId: null,
      createdAt: Date.now(),
      meta: { port },
    };
  }

  async assign(handle: SandboxHandle, projectId: string, workspaceDir: string): Promise<SandboxHandle> {
    await fsp.mkdir(LOG_DIR, { recursive: true });
    const logFile = path.join(LOG_DIR, `${projectId}.log`);
    const port = Number(handle.meta.port);

    if (!fs.existsSync(path.join(workspaceDir, "node_modules"))) {
      const install = await this.run("npm install --no-audit --no-fund --prefer-offline", workspaceDir, {
        timeoutMs: 5 * 60_000,
      });
      if (install.exitCode !== 0) throw new Error(`npm install failed:\n${install.output.slice(-4000)}`);
    }

    const out = fs.openSync(logFile, "w");
    const child = spawn(`npx vite --host 127.0.0.1 --port ${port} --strictPort`, {
      cwd: workspaceDir,
      shell: true,
      detached: true,
      stdio: ["ignore", out, out],
      env: { ...process.env, BROWSER: "none", FORCE_COLOR: "0" },
    });
    child.unref();

    return {
      ...handle,
      projectId,
      meta: { ...handle.meta, pid: child.pid ?? 0, logFile, dir: workspaceDir },
    };
  }

  async syncFile(): Promise<void> {
    /* host dir is the runtime dir */
  }

  async removeFile(handle: SandboxHandle, relPath: string): Promise<void> {
    const dir = String(handle.meta.dir);
    await fsp.rm(resolveSafe(dir, relPath), { force: true });
  }

  exec(handle: SandboxHandle, command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    return this.run(command, String(handle.meta.dir), opts);
  }

  private run(command: string, cwd: string, opts: ExecOptions = {}): Promise<ExecResult> {
    const timeoutMs = opts.timeoutMs ?? 120_000;
    return new Promise((resolve) => {
      const child = spawn(command, {
        cwd,
        shell: true,
        detached: process.platform !== "win32",
        env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
      });
      let output = "";
      let timedOut = false;
      const onChunk = (buf: Buffer) => {
        const s = buf.toString();
        output += s;
        if (output.length > 200_000) output = output.slice(-200_000);
        opts.onData?.(s);
      };
      child.stdout?.on("data", onChunk);
      child.stderr?.on("data", onChunk);
      const timer = setTimeout(() => {
        timedOut = true;
        if (child.pid) killTree(child.pid);
      }, timeoutMs);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ exitCode: code ?? (timedOut ? 124 : 1), output, timedOut });
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ exitCode: 1, output: output + String(err), timedOut });
      });
    });
  }

  async devServerLogs(handle: SandboxHandle, tailLines = 80): Promise<string> {
    const file = handle.meta.logFile ? String(handle.meta.logFile) : null;
    if (!file || !fs.existsSync(file)) return "";
    const text = await fsp.readFile(file, "utf8");
    return text.split(/\r?\n/).slice(-tailLines).join("\n");
  }

  async isAlive(handle: SandboxHandle): Promise<boolean> {
    const pid = Number(handle.meta.pid ?? 0);
    return pid > 0 && isPidAlive(pid);
  }

  async destroy(handle: SandboxHandle): Promise<void> {
    const pid = Number(handle.meta.pid ?? 0);
    if (pid > 0) killTree(pid);
  }
}
