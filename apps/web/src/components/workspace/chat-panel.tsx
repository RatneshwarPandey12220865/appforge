"use client";

import { AlertCircle, ArrowUp, Check, GitCommit, Loader2, Square, Wrench, X, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import { Textarea } from "../ui/input";

export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string; streaming?: boolean }
  | { kind: "tool"; id: string; name: string; summary: string; ok: boolean | null }
  | { kind: "heal"; id: string; attempt: number; errors: string }
  | { kind: "error"; id: string; text: string }
  | { kind: "checkpoint"; id: string; oid: string; message: string };

const TOOL_LABELS: Record<string, string> = {
  write_file: "Wrote",
  read_file: "Read",
  delete_file: "Deleted",
  list_files: "Listed files",
  run_command: "Ran",
  get_build_errors: "Checked build",
  search_docs: "Searched docs",
};

function ItemView({ item }: { item: ChatItem }) {
  switch (item.kind) {
    case "user":
      return (
        <div className="ml-8 rounded-xl rounded-tr-sm bg-ember-500/10 px-3 py-2 text-sm text-slate-100 ring-1 ring-ember-500/20">
          {item.text}
        </div>
      );
    case "assistant":
      return (
        <div className="prose-chat text-sm text-slate-200">
          <ReactMarkdown>{item.text || "…"}</ReactMarkdown>
          {item.streaming && <span className="inline-block h-3 w-1.5 animate-pulse-dot bg-ember-400" />}
        </div>
      );
    case "tool":
      return (
        <div className="flex items-center gap-2 rounded-md bg-ink-850 px-2 py-1 font-mono text-[11px] text-slate-400">
          {item.ok === null ? (
            <Loader2 className="h-3 w-3 animate-spin text-ember-400" />
          ) : item.ok ? (
            <Check className="h-3 w-3 text-emerald-400" />
          ) : (
            <X className="h-3 w-3 text-red-400" />
          )}
          <span className="text-slate-300">{TOOL_LABELS[item.name] ?? item.name}</span>
          <span className="truncate">{item.summary}</span>
        </div>
      );
    case "heal":
      return (
        <details className="rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5 text-xs text-amber-200">
          <summary className="flex cursor-pointer items-center gap-1.5">
            <Wrench className="h-3 w-3" /> Self-heal attempt {item.attempt}: build errors sent back to the agent
          </summary>
          <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[10px] text-amber-100/80">{item.errors}</pre>
        </details>
      );
    case "error":
      return (
        <div className="flex items-start gap-2 rounded-md border border-red-500/30 bg-red-500/5 px-2 py-1.5 text-xs text-red-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {item.text}
        </div>
      );
    case "checkpoint":
      return (
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <GitCommit className="h-3 w-3" /> Checkpoint <code className="text-slate-400">{item.oid.slice(0, 7)}</code> saved
        </div>
      );
  }
}

export function ChatPanel({
  items,
  running,
  creditsUsed,
  onSend,
  onCancel,
}: {
  items: ChatItem[];
  running: boolean;
  creditsUsed: number | null;
  onSend: (prompt: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items]);

  async function send() {
    const text = draft.trim();
    if (!text || running || sending) return;
    setSending(true);
    try {
      await onSend(text);
      setDraft("");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="scrollbar-thin flex-1 space-y-3 overflow-y-auto p-3">
        {items.length === 0 && (
          <div className="mt-10 text-center text-sm text-slate-500">
            <Zap className="mx-auto mb-2 h-5 w-5 text-ember-400" />
            Tell the agent what to build or change.
          </div>
        )}
        {items.map((item) => (
          <ItemView key={item.id} item={item} />
        ))}
        <div ref={bottom} />
      </div>
      <div className="border-t border-ink-800 p-3">
        {running && (
          <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin text-ember-400" /> Agent is working
              {creditsUsed !== null && <span className="text-slate-500">· {creditsUsed} credits</span>}
            </span>
            <button onClick={onCancel} className="flex items-center gap-1 text-slate-400 hover:text-red-300">
              <Square className="h-3 w-3" /> Stop
            </button>
          </div>
        )}
        <div className={cn("rounded-xl border border-ink-700 bg-ink-900 p-2", running && "opacity-60")}>
          <Textarea
            rows={3}
            value={draft}
            disabled={running}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={running ? "Wait for the current run to finish…" : "Make the sidebar dark, add a settings page…"}
            className="border-0 bg-transparent focus:ring-0"
            aria-label="Message the agent"
          />
          <div className="flex justify-end">
            <Button size="icon" aria-label="Send" onClick={() => void send()} disabled={!draft.trim() || running || sending}>
              <ArrowUp className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
