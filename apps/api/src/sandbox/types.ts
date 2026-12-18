/**
 * A sandbox is an isolated runtime for one project: it holds a copy of the
 * project's files, runs the Vite dev server, and executes commands the agent
 * asks for. The host workspace directory is the source of truth for files
 * (it is also the git repository used for checkpoints); drivers mirror writes
 * into the runtime.
 */
export interface SandboxHandle {
  /** Driver-specific id (container id or local process key). */
  id: string;
  driver: "docker" | "local";
  /** Where the preview gateway should proxy requests for this sandbox. */
  target: string;
  /** Project currently bound to this sandbox, or null while warm in the pool. */
  projectId: string | null;
  createdAt: number;
  /**
   * Driver-specific state (container ip, local pid/port, log file...).
   * Handles are serialised into Redis so any API or worker process can operate
   * on a sandbox without holding in-memory state.
   */
  meta: Record<string, string | number>;
}

export interface ExecOptions {
  timeoutMs?: number;
  cwd?: string;
  /** Streams combined stdout/stderr chunks as they arrive. */
  onData?: (chunk: string) => void;
}

export interface ExecResult {
  exitCode: number;
  output: string;
  timedOut: boolean;
}

export interface SandboxDriver {
  readonly name: "docker" | "local";
  /** Boot an unassigned sandbox (used to fill the warm pool). */
  boot(): Promise<SandboxHandle>;
  /** Bind a booted sandbox to a project: copy files in and start the dev server. */
  assign(handle: SandboxHandle, projectId: string, workspaceDir: string): Promise<SandboxHandle>;
  /** Mirror a single file write from the host workspace into the sandbox. */
  syncFile(handle: SandboxHandle, relPath: string, content: string): Promise<void>;
  removeFile(handle: SandboxHandle, relPath: string): Promise<void>;
  exec(handle: SandboxHandle, command: string, opts?: ExecOptions): Promise<ExecResult>;
  /** Recent dev-server output (used to surface runtime/compile errors). */
  devServerLogs(handle: SandboxHandle, tailLines?: number): Promise<string>;
  isAlive(handle: SandboxHandle): Promise<boolean>;
  destroy(handle: SandboxHandle): Promise<void>;
}
