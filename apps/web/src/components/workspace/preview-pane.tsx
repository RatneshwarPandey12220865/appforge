"use client";

import { AlertTriangle, ExternalLink, Monitor, RotateCw, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";

export function PreviewPane({ projectId, url, reloadKey }: { projectId: string; url: string; reloadKey: number }) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [manualKey, setManualKey] = useState(0);
  const [errors, setErrors] = useState<string[]>([]);
  const lastSent = useRef(0);

  // The template's index.html posts runtime errors to us; forward them to the
  // API so the agent's self-healing loop can see them.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      const data = e.data as { type?: string; message?: string; source?: string };
      if (data?.type !== "appforge:runtime-error" || !data.message) return;
      setErrors((prev) => [data.message!, ...prev].slice(0, 5));
      if (Date.now() - lastSent.current < 1500) return;
      lastSent.current = Date.now();
      void api(`/projects/${projectId}/runtime-errors`, {
        method: "POST",
        json: { message: data.message, source: data.source },
      }).catch(() => undefined);
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [projectId]);

  useEffect(() => setErrors([]), [reloadKey]);

  return (
    <div className="flex h-full flex-col bg-ink-900">
      <div className="flex h-9 items-center gap-2 border-b border-ink-800 px-2">
        <Button variant="ghost" size="icon" aria-label="Reload preview" onClick={() => setManualKey((k) => k + 1)}>
          <RotateCw className="h-3.5 w-3.5" />
        </Button>
        <div className="flex-1 truncate rounded-md bg-ink-950 px-2 py-1 font-mono text-[11px] text-slate-400">{url}</div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Desktop width"
          className={cn(device === "desktop" && "text-ember-400")}
          onClick={() => setDevice("desktop")}
        >
          <Monitor className="h-3.5 w-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Mobile width"
          className={cn(device === "mobile" && "text-ember-400")}
          onClick={() => setDevice("mobile")}
        >
          <Smartphone className="h-3.5 w-3.5" />
        </Button>
        <a href={url} target="_blank" rel="noreferrer" aria-label="Open preview in a new tab">
          <Button variant="ghost" size="icon" tabIndex={-1}>
            <ExternalLink className="h-3.5 w-3.5" />
          </Button>
        </a>
      </div>
      <div className="relative flex flex-1 justify-center overflow-hidden bg-[#0f1117]">
        <iframe
          key={`${reloadKey}-${manualKey}`}
          src={url}
          title="App preview"
          className={cn("h-full bg-white transition-all", device === "mobile" ? "my-4 w-[390px] rounded-2xl border-8 border-ink-700" : "w-full")}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
        />
        {errors.length > 0 && (
          <div className="absolute bottom-3 left-3 right-3 rounded-lg border border-red-500/40 bg-red-950/90 p-3 text-xs text-red-200 shadow-lg">
            <p className="mb-1 flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5" /> Runtime error — sent to the agent on the next run
            </p>
            <p className="line-clamp-2 font-mono">{errors[0]}</p>
          </div>
        )}
      </div>
    </div>
  );
}
