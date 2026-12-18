"use client";

import { ArrowRight, Boxes, GitBranch, RefreshCcw, Rocket, ShieldCheck, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Navbar } from "@/components/navbar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { api, type Project } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const EXAMPLES = [
  "An expense tracker with login, categories and monthly charts",
  "A kanban board with drag-free columns and a dark sidebar",
  "A habit tracker with streaks and a weekly heatmap",
  "A recipe book with search, tags and a shopping list",
];

const FEATURES = [
  { icon: Boxes, title: "Isolated sandboxes", body: "Every project runs in its own container with CPU, memory and network limits." },
  { icon: RefreshCcw, title: "Self-healing builds", body: "Build and runtime errors go straight back to the agent until the app compiles cleanly." },
  { icon: GitBranch, title: "Checkpoints", body: "Every AI change is a git commit. Roll back to any version in one click." },
  { icon: Zap, title: "Live preview", body: "Your app is live at its own URL while the agent types, with hot reload." },
  { icon: ShieldCheck, title: "Metered credits", body: "Per-user credits and plan limits keep AI spend predictable." },
  { icon: Rocket, title: "One-click deploy", body: "Ship to Vercel or export the code to a GitHub repo." },
];

export default function Home() {
  const router = useRouter();
  const { user } = useAuth();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (!prompt.trim()) return;
    if (!user) {
      sessionStorage.setItem("appforge.pendingPrompt", prompt);
      router.push("/register");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { project, runId } = await api<{ project: Project; runId: string | null }>("/projects", {
        method: "POST",
        json: { prompt },
      });
      router.push(`/projects/${project.id}${runId ? `?run=${runId}` : ""}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-grid">
      <Navbar />
      <main className="mx-auto max-w-4xl px-4 pb-24 pt-20">
        <p className="mb-4 text-center text-xs font-medium uppercase tracking-[0.2em] text-ember-400">Prompt → running app</p>
        <h1 className="text-center text-4xl font-semibold tracking-tight text-white sm:text-6xl">
          Describe it.
          <br />
          <span className="text-ember-400">Watch it get built.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-center text-slate-400">
          An AI engineer writes a full React app inside a sandbox, runs it, fixes its own errors and gives you a live URL.
        </p>

        <div className="mt-10 rounded-2xl border border-ink-700 bg-ink-900/90 p-3 shadow-2xl shadow-ember-500/5">
          <Textarea
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void start();
            }}
            placeholder="Build me an expense tracker with login and charts…"
            className="border-0 bg-transparent text-base focus:ring-0"
            aria-label="Describe your app"
          />
          <div className="flex items-center justify-between px-1 pt-2">
            <span className="text-xs text-slate-500">Ctrl + Enter to build</span>
            <Button onClick={() => void start()} disabled={busy || !prompt.trim()}>
              {busy ? "Creating sandbox…" : "Build it"} <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        {error && <p className="mt-3 text-center text-sm text-red-400">{error}</p>}

        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              onClick={() => setPrompt(ex)}
              className="rounded-full border border-ink-700 bg-ink-900 px-3 py-1.5 text-xs text-slate-400 transition hover:border-ember-500 hover:text-slate-200"
            >
              {ex}
            </button>
          ))}
        </div>

        <section className="mt-24 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-xl border border-ink-800 bg-ink-900/70 p-5">
              <Icon className="h-5 w-5 text-ember-400" aria-hidden />
              <h3 className="mt-3 font-medium text-white">{title}</h3>
              <p className="mt-1 text-sm text-slate-400">{body}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
