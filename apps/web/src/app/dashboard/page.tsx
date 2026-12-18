"use client";

import { ExternalLink, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Navbar } from "@/components/navbar";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/card";
import { api, type Project } from "@/lib/api";
import { useRequireAuth } from "@/lib/auth";
import { timeAgo } from "@/lib/utils";

export default function Dashboard() {
  const { user } = useRequireAuth();
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!user) return;
    api<{ projects: Project[] }>("/projects").then((r) => setProjects(r.projects));
  }, [user]);

  async function createBlank() {
    setCreating(true);
    const { project } = await api<{ project: Project }>("/projects", { method: "POST", json: { name: "Untitled app" } });
    router.push(`/projects/${project.id}`);
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this project and its sandbox? This cannot be undone.")) return;
    await api(`/projects/${id}`, { method: "DELETE" });
    setProjects((ps) => ps?.filter((p) => p.id !== id) ?? null);
  }

  return (
    <div className="min-h-screen">
      <Navbar />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <div className="flex items-end justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-white">Your projects</h1>
            <p className="text-sm text-slate-400">Each project has its own sandbox, preview URL and history.</p>
          </div>
          <Button onClick={() => void createBlank()} disabled={creating}>
            <Plus className="h-4 w-4" /> New project
          </Button>
        </div>

        {projects === null ? (
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-36 animate-pulse rounded-xl bg-ink-900" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <Card className="mt-8 p-10 text-center">
            <p className="text-slate-300">No projects yet.</p>
            <Link href="/" className="mt-2 inline-block text-sm text-ember-400 hover:underline">
              Describe your first app →
            </Link>
          </Card>
        ) : (
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((p) => (
              <Card key={p.id} className="group flex flex-col p-5 transition hover:border-ember-500/60">
                <Link href={`/projects/${p.id}`} className="flex-1">
                  <h2 className="font-medium text-white">{p.name}</h2>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-400">{p.description ?? "No description"}</p>
                </Link>
                <div className="mt-4 flex items-center justify-between text-xs text-slate-500">
                  <span>Updated {timeAgo(p.updatedAt)}</span>
                  <div className="flex items-center gap-1">
                    {p.deployedUrl && (
                      <a href={p.deployedUrl} target="_blank" rel="noreferrer">
                        <Badge tone="success">
                          Live <ExternalLink className="h-3 w-3" />
                        </Badge>
                      </a>
                    )}
                    <Button variant="ghost" size="icon" aria-label={`Delete ${p.name}`} onClick={() => void remove(p.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
