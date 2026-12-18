"use client";

import { History, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { Checkpoint } from "@/lib/api";
import { timeAgo } from "@/lib/utils";
import { Button } from "../ui/button";

export function CheckpointsPanel({
  checkpoints,
  disabled,
  onRestore,
}: {
  checkpoints: Checkpoint[];
  disabled: boolean;
  onRestore: (oid: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div className="scrollbar-thin h-full overflow-y-auto p-3">
      <p className="mb-3 flex items-center gap-1.5 text-xs text-slate-500">
        <History className="h-3.5 w-3.5" /> Every change is a git commit. Restoring creates a new checkpoint, so nothing is lost.
      </p>
      <ol className="relative space-y-1 border-l border-ink-700 pl-4">
        {checkpoints.map((c, i) => (
          <li key={c.oid} className="group relative rounded-md px-2 py-2 hover:bg-ink-850">
            <span className="absolute -left-[21px] top-3.5 h-2 w-2 rounded-full bg-ink-600 ring-4 ring-ink-950 group-first:bg-ember-400" />
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm text-slate-200">{c.message}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  {c.oid.slice(0, 7)} · {timeAgo(c.timestamp)}
                </p>
              </div>
              {i > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled || busy !== null}
                  onClick={async () => {
                    setBusy(c.oid);
                    try {
                      await onRestore(c.oid);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  <RotateCcw className="h-3 w-3" /> {busy === c.oid ? "Restoring…" : "Restore"}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
