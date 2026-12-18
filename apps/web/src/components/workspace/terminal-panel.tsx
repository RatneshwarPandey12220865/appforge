"use client";

import "@xterm/xterm/css/xterm.css";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";

export interface TerminalHandle {
  write(data: string): void;
  clear(): void;
}

/** Read-only xterm.js view of the agent's commands and their output. */
export function TerminalPanel({ ref }: { ref: Ref<TerminalHandle> }) {
  const container = useRef<HTMLDivElement>(null);
  const term = useRef<import("@xterm/xterm").Terminal | null>(null);
  const pending = useRef<string[]>([]);

  useImperativeHandle(ref, () => ({
    write(data) {
      if (term.current) term.current.write(data);
      else pending.current.push(data);
    },
    clear() {
      term.current?.clear();
    },
  }));

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (disposed || !container.current) return;
      const t = new Terminal({
        convertEol: true,
        disableStdin: true,
        fontSize: 12,
        fontFamily: "JetBrains Mono, ui-monospace, monospace",
        theme: { background: "#07080c", foreground: "#cbd5e1", cursor: "#f97316" },
      });
      const fit = new FitAddon();
      t.loadAddon(fit);
      t.open(container.current);
      fit.fit();
      t.writeln("\x1b[38;5;208mAppForge sandbox terminal\x1b[0m — commands the agent runs appear here.");
      for (const chunk of pending.current) t.write(chunk);
      pending.current = [];
      term.current = t;
      const ro = new ResizeObserver(() => fit.fit());
      ro.observe(container.current);
      cleanup = () => {
        ro.disconnect();
        t.dispose();
      };
    })();
    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return <div ref={container} className="h-full w-full bg-ink-950 px-2 py-1" />;
}
