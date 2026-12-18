import Docker from "dockerode";
import { PassThrough, Writable } from "node:stream";
import * as tar from "tar";
import tarStream from "tar-stream";
import { env } from "../../config";
import type { ExecOptions, ExecResult, SandboxDriver, SandboxHandle } from "../types";

const DEV_PORT = 5173;
const WORKDIR = "/workspace";

/**
 * Docker driver — one container per project.
 *
 * Isolation:
 *  - optional gVisor runtime (SANDBOX_RUNTIME=runsc) so AI-written code never
 *    talks to the host kernel directly
 *  - CPU, memory and pids limits, all capabilities dropped, no-new-privileges
 *  - attached only to SANDBOX_NETWORK, which should be an `internal` docker
 *    network whose only egress is an npm registry proxy (see docker-compose.yml)
 */
export class DockerDriver implements SandboxDriver {
  readonly name = "docker" as const;
  private docker = new Docker();

  async boot(): Promise<SandboxHandle> {
    const container = await this.docker.createContainer({
      Image: env.SANDBOX_IMAGE,
      Cmd: ["sleep", "infinity"],
      WorkingDir: WORKDIR,
      User: "node",
      Labels: { "appforge.sandbox": "1" },
      Env: [
        "CI=1",
        "BROWSER=none",
        `DEV_PORT=${DEV_PORT}`,
        ...(process.env.NPM_REGISTRY_PROXY ? [`npm_config_registry=${process.env.NPM_REGISTRY_PROXY}`] : []),
      ],
      ExposedPorts: { [`${DEV_PORT}/tcp`]: {} },
      HostConfig: {
        Runtime: env.SANDBOX_RUNTIME || undefined,
        NanoCpus: Math.round(env.SANDBOX_CPUS * 1e9),
        Memory: env.SANDBOX_MEMORY_MB * 1024 * 1024,
        MemorySwap: env.SANDBOX_MEMORY_MB * 1024 * 1024,
        PidsLimit: 512,
        CapDrop: ["ALL"],
        SecurityOpt: ["no-new-privileges"],
        NetworkMode: env.SANDBOX_NETWORK,
        AutoRemove: false,
      },
    });
    await container.start();
    const info = await container.inspect();
    const ip = info.NetworkSettings.Networks[env.SANDBOX_NETWORK]?.IPAddress ?? info.NetworkSettings.IPAddress;
    return {
      id: container.id,
      driver: "docker",
      target: `http://${ip}:${DEV_PORT}`,
      projectId: null,
      createdAt: Date.now(),
      meta: { ip },
    };
  }

  async assign(handle: SandboxHandle, projectId: string, workspaceDir: string): Promise<SandboxHandle> {
    const container = this.docker.getContainer(handle.id);
    // Stream the workspace (minus heavy/derived dirs) into the container as a tarball.
    const archive = tar.c(
      {
        cwd: workspaceDir,
        portable: true,
        filter: (p) => !/(^|\/)(node_modules|\.git|dist)(\/|$)/.test(p),
      },
      ["."],
    );
    await container.putArchive(archive as unknown as NodeJS.ReadableStream, { path: WORKDIR });
    // start-dev.sh (baked into the sandbox image) reuses the pre-installed
    // template node_modules when package.json is unchanged, otherwise runs
    // npm install, then starts Vite in the background logging to /tmp/dev.log.
    const res = await this.exec(handle, "/usr/local/bin/start-dev.sh", { timeoutMs: 5 * 60_000 });
    if (res.exitCode !== 0) throw new Error(`Sandbox failed to start dev server:\n${res.output.slice(-4000)}`);
    return { ...handle, projectId };
  }

  async syncFile(handle: SandboxHandle, relPath: string, content: string): Promise<void> {
    const pack = tarStream.pack();
    pack.entry({ name: relPath, mode: 0o644 }, content);
    pack.finalize();
    await this.docker.getContainer(handle.id).putArchive(pack as unknown as NodeJS.ReadableStream, { path: WORKDIR });
  }

  async removeFile(handle: SandboxHandle, relPath: string): Promise<void> {
    await this.exec(handle, `rm -f -- ${shellQuote(relPath)}`);
  }

  async exec(handle: SandboxHandle, command: string, opts: ExecOptions = {}): Promise<ExecResult> {
    const timeoutSec = Math.ceil((opts.timeoutMs ?? 120_000) / 1000);
    const container = this.docker.getContainer(handle.id);
    const exec = await container.exec({
      // coreutils `timeout` guarantees the command dies even if we lose the stream
      Cmd: ["sh", "-lc", `timeout ${timeoutSec} sh -c ${shellQuote(command)}`],
      AttachStdout: true,
      AttachStderr: true,
      WorkingDir: opts.cwd ?? WORKDIR,
    });
    const stream = await exec.start({ hijack: true, stdin: false });

    let output = "";
    const collector = new Writable({
      write(chunk: Buffer, _enc, cb) {
        const s = chunk.toString();
        output += s;
        if (output.length > 200_000) output = output.slice(-200_000);
        opts.onData?.(s);
        cb();
      },
    });
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    stdout.pipe(collector);
    stderr.pipe(collector);
    this.docker.modem.demuxStream(stream, stdout, stderr);

    await new Promise<void>((resolve) => {
      stream.on("end", resolve);
      stream.on("close", resolve);
      stream.on("error", () => resolve());
    });
    const { ExitCode } = await exec.inspect();
    const exitCode = ExitCode ?? 1;
    return { exitCode, output, timedOut: exitCode === 124 };
  }

  async devServerLogs(handle: SandboxHandle, tailLines = 80): Promise<string> {
    const res = await this.exec(handle, `tail -n ${tailLines} /tmp/dev.log 2>/dev/null || true`, {
      timeoutMs: 10_000,
    });
    return res.output;
  }

  async isAlive(handle: SandboxHandle): Promise<boolean> {
    try {
      const info = await this.docker.getContainer(handle.id).inspect();
      return Boolean(info.State.Running);
    } catch {
      return false;
    }
  }

  async destroy(handle: SandboxHandle): Promise<void> {
    try {
      await this.docker.getContainer(handle.id).remove({ force: true });
    } catch {
      /* already removed */
    }
  }
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
