import { env } from "../config";
import { badRequest } from "../lib/errors";

interface VercelDeployment {
  id: string;
  url: string;
  readyState: "QUEUED" | "BUILDING" | "INITIALIZING" | "READY" | "ERROR" | "CANCELED";
}

const API = "https://api.vercel.com";

function qs() {
  return env.VERCEL_TEAM_ID ? `?teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}` : "";
}

/**
 * Deploy a Vite project to Vercel using inline files (no git needed).
 * Vercel builds it with `npm run build` and serves `dist/`.
 */
export async function deployToVercel(opts: {
  name: string;
  files: Record<string, string>;
  token?: string;
}): Promise<VercelDeployment> {
  const token = opts.token || env.VERCEL_TOKEN;
  if (!token) throw badRequest("Connect a Vercel token to deploy");
  const res = await fetch(`${API}/v13/deployments${qs()}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: opts.name,
      target: "production",
      files: Object.entries(opts.files).map(([file, data]) => ({ file, data, encoding: "utf-8" })),
      projectSettings: {
        framework: "vite",
        buildCommand: "npm run build",
        outputDirectory: "dist",
        installCommand: "npm install",
      },
    }),
  });
  if (!res.ok) throw new Error(`Vercel deploy failed (${res.status}): ${await res.text()}`);
  return (await res.json()) as VercelDeployment;
}

export async function getVercelDeployment(id: string, token?: string): Promise<VercelDeployment> {
  const res = await fetch(`${API}/v13/deployments/${id}${qs()}`, {
    headers: { Authorization: `Bearer ${token || env.VERCEL_TOKEN}` },
  });
  if (!res.ok) throw new Error(`Vercel status check failed (${res.status})`);
  return (await res.json()) as VercelDeployment;
}

export async function waitForVercel(id: string, token?: string, timeoutMs = 5 * 60_000): Promise<VercelDeployment> {
  const start = Date.now();
  for (;;) {
    const d = await getVercelDeployment(id, token);
    if (d.readyState === "READY" || d.readyState === "ERROR" || d.readyState === "CANCELED") return d;
    if (Date.now() - start > timeoutMs) return d;
    await new Promise((r) => setTimeout(r, 4_000));
  }
}
