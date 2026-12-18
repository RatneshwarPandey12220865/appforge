"use client";

import { ExternalLink, Github, Rocket } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, type Deployment } from "@/lib/api";
import { timeAgo } from "@/lib/utils";
import { Button } from "../ui/button";
import { Badge } from "../ui/card";
import { Input, Label } from "../ui/input";

export function DeployPanel({ projectId, projectName }: { projectId: string; projectName: string }) {
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [vercelToken, setVercelToken] = useState("");
  const [gh, setGh] = useState({ token: "", repoName: projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-"), private: true });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ deployments: Deployment[] }>(`/projects/${projectId}/deployments`);
    setDeployments(r.deployments);
  }, [projectId]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [load]);

  async function deploy() {
    setBusy(true);
    setMessage(null);
    try {
      await api(`/projects/${projectId}/deploy`, {
        method: "POST",
        json: { provider: "vercel", token: vercelToken || undefined },
      });
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Deploy failed");
    } finally {
      setBusy(false);
    }
  }

  async function exportRepo() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ url: string }>(`/projects/${projectId}/export/github`, { method: "POST", json: gh });
      setMessage(`Exported to ${r.url}`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(false);
    }
  }

  const tone = (s: Deployment["status"]) => (s === "ready" ? "success" : s === "error" ? "danger" : "warning");

  return (
    <div className="scrollbar-thin h-full space-y-6 overflow-y-auto p-4">
      <section>
        <h3 className="flex items-center gap-2 text-sm font-medium text-white">
          <Rocket className="h-4 w-4 text-ember-400" /> Deploy to Vercel
        </h3>
        <div className="mt-3">
          <Label htmlFor="vt">Vercel token (optional if set on the server)</Label>
          <Input id="vt" type="password" value={vercelToken} onChange={(e) => setVercelToken(e.target.value)} />
        </div>
        <Button className="mt-3 w-full" onClick={() => void deploy()} disabled={busy}>
          Deploy
        </Button>
        <ul className="mt-3 space-y-2">
          {deployments.map((d) => (
            <li key={d.id} className="flex items-center justify-between rounded-md bg-ink-850 px-3 py-2 text-xs">
              <span className="flex items-center gap-2">
                <Badge tone={tone(d.status)}>{d.status}</Badge>
                <span className="text-slate-500">{timeAgo(d.createdAt)}</span>
              </span>
              {d.url ? (
                <a href={d.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-ember-400 hover:underline">
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              ) : d.error ? (
                <span className="max-w-[60%] truncate text-red-300" title={d.error}>
                  {d.error}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="flex items-center gap-2 text-sm font-medium text-white">
          <Github className="h-4 w-4" /> Export to GitHub
        </h3>
        <div className="mt-3 space-y-3">
          <div>
            <Label htmlFor="ght">Personal access token (repo scope)</Label>
            <Input id="ght" type="password" value={gh.token} onChange={(e) => setGh({ ...gh, token: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="ghr">Repository name</Label>
            <Input id="ghr" value={gh.repoName} onChange={(e) => setGh({ ...gh, repoName: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <input type="checkbox" checked={gh.private} onChange={(e) => setGh({ ...gh, private: e.target.checked })} />
            Private repository
          </label>
          <Button variant="secondary" className="w-full" onClick={() => void exportRepo()} disabled={busy || !gh.token}>
            Export code
          </Button>
        </div>
      </section>
      {message && <p className="break-all text-xs text-slate-300">{message}</p>}
    </div>
  );
}
