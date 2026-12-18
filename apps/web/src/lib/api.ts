export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface User {
  id: string;
  name: string;
  email: string;
  plan: "free" | "pro" | "team";
  credits: number;
}

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  previewUrl: string;
  deployedUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface Run {
  id: string;
  prompt: string;
  status: RunStatus;
  error: string | null;
  creditsUsed: number;
  healAttempts: number;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  runId: string | null;
  createdAt: string;
}

export interface Checkpoint {
  oid: string;
  message: string;
  timestamp: number;
}

export interface Deployment {
  id: string;
  provider: string;
  status: "pending" | "building" | "ready" | "error";
  url: string | null;
  error: string | null;
  createdAt: string;
}

export type RunEvent = { seq: number } & (
  | { type: "status"; status: RunStatus }
  | { type: "token"; text: string }
  | { type: "assistant_message"; text: string }
  | { type: "tool_call"; id: string; name: string; summary: string }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string }
  | { type: "file"; action: "write" | "delete"; path: string; diff?: string }
  | { type: "terminal"; data: string }
  | { type: "heal"; attempt: number; errors: string }
  | { type: "usage"; creditsUsed: number; balance: number }
  | { type: "checkpoint"; oid: string; message: string }
  | { type: "preview"; url: string }
  | { type: "error"; message: string }
  | { type: "done"; status: RunStatus }
);

export const RUN_EVENT_TYPES: RunEvent["type"][] = [
  "status",
  "token",
  "assistant_message",
  "tool_call",
  "tool_result",
  "file",
  "terminal",
  "heal",
  "usage",
  "checkpoint",
  "preview",
  "error",
  "done",
];

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

const TOKEN_KEY = "appforge.token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(init.json);
  }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers, body });
  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) throw new ApiError(res.status, data.message ?? res.statusText, data.error);
  return data as T;
}

export function runEventsUrl(runId: string): string {
  return `${API_URL}/runs/${runId}/events?token=${encodeURIComponent(getToken() ?? "")}`;
}
