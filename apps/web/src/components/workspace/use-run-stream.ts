"use client";

import { useEffect, useRef } from "react";
import { RUN_EVENT_TYPES, runEventsUrl, type RunEvent } from "@/lib/api";

/**
 * Subscribe to a run's Server-Sent Events. The server replays persisted
 * events first, so reconnecting (or opening the page mid-run) catches up.
 */
export function useRunStream(runId: string | null, onEvent: (e: RunEvent) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!runId) return;
    const source = new EventSource(runEventsUrl(runId));
    const listener = (msg: MessageEvent<string>) => {
      const event = JSON.parse(msg.data) as RunEvent;
      handler.current(event);
      if (event.type === "done") source.close();
    };
    for (const type of RUN_EVENT_TYPES) source.addEventListener(type, listener as EventListener);
    return () => source.close();
  }, [runId]);
}
