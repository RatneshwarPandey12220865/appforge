"use client";

import { ArrowLeft, Coins } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { ChatPanel, type ChatItem } from "@/components/workspace/chat-panel";
import { CheckpointsPanel } from "@/components/workspace/checkpoints-panel";
import { CodeEditor } from "@/components/workspace/code-editor";
import { DeployPanel } from "@/components/workspace/deploy-panel";
import { FileTree } from "@/components/workspace/file-tree";
import { PreviewPane } from "@/components/workspace/preview-pane";
import { TerminalPanel, type TerminalHandle } from "@/components/workspace/terminal-panel";
import { useRunStream } from "@/components/workspace/use-run-stream";
import { Badge } from "@/components/ui/card";
import { api, type ChatMessage, type Checkpoint, type Project, type Run, type RunEvent } from "@/lib/api";
import { useRequireAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

type SideTab = "chat" | "history" | "deploy";

function Handle({ vertical = false }: { vertical?: boolean }) {
  return (
    <PanelResizeHandle
      className={cn("bg-ink-800 transition-colors hover:bg-ember-500/60", vertical ? "h-px" : "w-px")}
    />
  );
}

function Workspace() {
  const { id: projectId } = useParams<{ id: string }>();
  const search = useSearchParams();
  const { user, setCredits } = useRequireAuth();

  const [project, setProject] = useState<Project | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>("src/App.tsx");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [runId, setRunId] = useState<string | null>(search.get("run"));
  const [running, setRunning] = useState(false);
  const [creditsUsed, setCreditsUsed] = useState<number | null>(null);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const [previewKey, setPreviewKey] = useState(0);
  const [tab, setTab] = useState<SideTab>("chat");
  const terminal = useRef<TerminalHandle>(null);
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;

  const loadFiles = useCallback(async () => {
    const r = await api<{ files: string[] }>(`/projects/${projectId}/files`);
    setFiles(r.files);
  }, [projectId]);

  const loadCheckpoints = useCallback(async () => {
    const r = await api<{ checkpoints: Checkpoint[] }>(`/projects/${projectId}/checkpoints`);
    setCheckpoints(r.checkpoints);
  }, [projectId]);

  const openFile = useCallback(
    async (path: string) => {
      setActiveFile(path);
      setDirty(false);
      try {
        const r = await api<{ content: string }>(`/projects/${projectId}/files/content?path=${encodeURIComponent(path)}`);
        setContent(r.content);
      } catch {
        setContent("");
      }
    },
    [projectId],
  );

  // Initial load
  useEffect(() => {
    if (!user) return;
    void (async () => {
      const [{ project }, { messages }, { runs }] = await Promise.all([
        api<{ project: Project }>(`/projects/${projectId}`),
        api<{ messages: ChatMessage[] }>(`/projects/${projectId}/messages`),
        api<{ runs: Run[] }>(`/projects/${projectId}/runs`),
      ]);
      setProject(project);
      setItems(
        messages
          .filter((m) => m.role !== "system")
          .map((m) => ({ kind: m.role === "user" ? "user" : "assistant", id: m.id, text: m.content }) as ChatItem),
      );
      const active = runs.find((r) => r.status === "queued" || r.status === "running");
      if (active) {
        setRunId(active.id);
        setRunning(true);
      }
      await Promise.all([loadFiles(), loadCheckpoints(), openFile("src/App.tsx")]);
      // Wake the sandbox so the preview is ready even when no run is active.
      void api(`/projects/${projectId}/sandbox/wake`, { method: "POST" })
        .then(() => setPreviewKey((k) => k + 1))
        .catch(() => undefined);
    })();
  }, [user, projectId, loadFiles, loadCheckpoints, openFile]);

  useRunStream(runId, (e: RunEvent) => {
    switch (e.type) {
      case "status":
        setRunning(e.status === "queued" || e.status === "running");
        break;
      case "token":
        setItems((prev) => {
          const last = prev[prev.length - 1];
          if (last?.kind === "assistant" && last.streaming) {
            return [...prev.slice(0, -1), { ...last, text: last.text + e.text }];
          }
          return [...prev, { kind: "assistant", id: `stream-${e.seq}`, text: e.text, streaming: true }];
        });
        break;
      case "tool_call":
        setItems((prev) => [
          ...prev.map((i) => (i.kind === "assistant" && i.streaming ? { ...i, streaming: false } : i)),
          { kind: "tool", id: e.id, name: e.name, summary: e.summary, ok: null },
        ]);
        break;
      case "tool_result":
        setItems((prev) =>
          prev.some((i) => i.id === e.id)
            ? prev.map((i) => (i.kind === "tool" && i.id === e.id ? { ...i, ok: e.ok } : i))
            : [...prev, { kind: "tool", id: e.id, name: e.name, summary: e.summary, ok: e.ok }],
        );
        break;
      case "file":
        setChanged((s) => new Set(s).add(e.path));
        void loadFiles();
        if (e.path === activeFileRef.current) void openFile(e.path);
        break;
      case "terminal":
        terminal.current?.write(e.data);
        break;
      case "heal":
        setItems((prev) => [...prev, { kind: "heal", id: `heal-${e.seq}`, attempt: e.attempt, errors: e.errors }]);
        break;
      case "usage":
        setCreditsUsed(e.creditsUsed);
        setCredits(e.balance);
        break;
      case "checkpoint":
        setItems((prev) => [...prev, { kind: "checkpoint", id: `cp-${e.oid}`, oid: e.oid, message: e.message }]);
        void loadCheckpoints();
        setPreviewKey((k) => k + 1);
        break;
      case "preview":
        setPreviewKey((k) => k + 1);
        break;
      case "assistant_message":
        // Replace the streamed draft(s) of this run with the final summary.
        setItems((prev) => [
          ...prev.filter((i) => !(i.kind === "assistant" && i.streaming !== undefined)),
          { kind: "assistant", id: `final-${e.seq}`, text: e.text },
        ]);
        break;
      case "error":
        setItems((prev) => [...prev, { kind: "error", id: `err-${e.seq}`, text: e.message }]);
        break;
      case "done":
        setRunning(false);
        setItems((prev) => prev.map((i) => (i.kind === "assistant" && i.streaming ? { ...i, streaming: false } : i)));
        break;
    }
  });

  async function send(prompt: string) {
    setItems((prev) => [...prev, { kind: "user", id: `u-${Date.now()}`, text: prompt }]);
    setCreditsUsed(0);
    setChanged(new Set());
    try {
      const { run } = await api<{ run: Run }>(`/projects/${projectId}/runs`, { method: "POST", json: { prompt } });
      setRunning(true);
      setRunId(run.id);
    } catch (e) {
      setItems((prev) => [...prev, { kind: "error", id: `err-${Date.now()}`, text: e instanceof Error ? e.message : "Failed" }]);
    }
  }

  async function save() {
    if (!activeFile || !dirty) return;
    await api(`/projects/${projectId}/files`, { method: "PUT", json: { path: activeFile, content } });
    setDirty(false);
    void loadCheckpoints();
  }

  async function restore(oid: string) {
    await api(`/projects/${projectId}/checkpoints/${oid}/restore`, { method: "POST" });
    await Promise.all([loadFiles(), loadCheckpoints()]);
    if (activeFile) await openFile(activeFile);
    setPreviewKey((k) => k + 1);
  }

  if (!project) {
    return <div className="flex h-screen items-center justify-center text-sm text-slate-500">Loading workspace…</div>;
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-ink-800 px-3">
        <div className="flex items-center gap-3">
          <Link href="/dashboard" aria-label="Back to projects" className="text-slate-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="text-sm font-medium text-white">{project.name}</span>
          {running ? <Badge tone="accent">building</Badge> : <Badge tone="success">ready</Badge>}
        </div>
        <span className="flex items-center gap-1.5 text-xs text-slate-400">
          <Coins className="h-3.5 w-3.5 text-ember-400" /> {user?.credits.toLocaleString()} credits
        </span>
      </header>

      <PanelGroup direction="horizontal" className="flex-1" autoSaveId="appforge-workspace">
        <Panel defaultSize={27} minSize={20}>
          <div className="flex h-full flex-col">
            <div className="flex shrink-0 border-b border-ink-800 text-xs">
              {(["chat", "history", "deploy"] as SideTab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cn(
                    "flex-1 py-2 capitalize",
                    tab === t ? "border-b-2 border-ember-400 text-white" : "text-slate-500 hover:text-slate-300",
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              {tab === "chat" && (
                <ChatPanel
                  items={items}
                  running={running}
                  creditsUsed={creditsUsed}
                  onSend={send}
                  onCancel={() => runId && void api(`/runs/${runId}/cancel`, { method: "POST" })}
                />
              )}
              {tab === "history" && <CheckpointsPanel checkpoints={checkpoints} disabled={running} onRestore={restore} />}
              {tab === "deploy" && <DeployPanel projectId={projectId} projectName={project.name} />}
            </div>
          </div>
        </Panel>
        <Handle />
        <Panel defaultSize={38} minSize={20}>
          <PanelGroup direction="vertical">
            <Panel defaultSize={70} minSize={30}>
              <PanelGroup direction="horizontal">
                <Panel defaultSize={30} minSize={15} className="border-r border-ink-800 bg-ink-900">
                  <FileTree files={files} active={activeFile} recentlyChanged={changed} onSelect={(p) => void openFile(p)} />
                </Panel>
                <Panel defaultSize={70}>
                  <CodeEditor
                    path={activeFile}
                    value={content}
                    dirty={dirty}
                    readOnly={running}
                    onChange={(v) => {
                      setContent(v);
                      setDirty(true);
                    }}
                    onSave={() => void save()}
                  />
                </Panel>
              </PanelGroup>
            </Panel>
            <Handle vertical />
            <Panel defaultSize={30} minSize={10}>
              <TerminalPanel ref={terminal} />
            </Panel>
          </PanelGroup>
        </Panel>
        <Handle />
        <Panel defaultSize={35} minSize={20}>
          <PreviewPane projectId={projectId} url={project.previewUrl} reloadKey={previewKey} />
        </Panel>
      </PanelGroup>
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense fallback={<div className="flex h-screen items-center justify-center text-sm text-slate-500">Loading…</div>}>
      <Workspace />
    </Suspense>
  );
}
