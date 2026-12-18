import http from "node:http";
import httpProxy from "http-proxy";
import { Redis } from "ioredis";
import { slugFromHost } from "./routing";

/**
 * Wildcard preview gateway.
 *
 * DNS: *.preview.example.dev -> this service (behind Caddy/Traefik for TLS).
 * For each request it looks up `preview:<slug>` in Redis to find the sandbox's
 * dev server and proxies HTTP and WebSocket (Vite HMR) traffic to it. If the
 * sandbox is asleep it asks the API to wake it, so a shared preview link
 * always works.
 */
const PORT = Number(process.env.GATEWAY_PORT ?? 8080);
const PREVIEW_DOMAIN = process.env.PREVIEW_DOMAIN ?? "preview.localhost:8080";
const API_URL = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN ?? "dev-internal-token";

const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const proxy = httpProxy.createProxyServer({ ws: true, xfwd: true, proxyTimeout: 60_000 });

interface Route {
  target: string;
  projectId: string;
}

const cache = new Map<string, { route: Route; expires: number }>();

async function wake(slug: string): Promise<Route | null> {
  const res = await fetch(`${API_URL}/internal/sandboxes/wake`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-internal-token": INTERNAL_TOKEN },
    body: JSON.stringify({ slug }),
  });
  if (!res.ok) return null;
  return (await res.json()) as Route;
}

async function resolve(slug: string): Promise<Route | null> {
  const hit = cache.get(slug);
  if (hit && hit.expires > Date.now()) return hit.route;
  const raw = await redis.get(`preview:${slug}`);
  const route = raw ? (JSON.parse(raw) as Route) : await wake(slug);
  if (route) cache.set(slug, { route, expires: Date.now() + 5_000 });
  return route;
}

/** Throttled activity tracking so idle sandboxes can be reaped. */
const lastTouch = new Map<string, number>();
function touch(projectId: string) {
  const now = Date.now();
  if ((lastTouch.get(projectId) ?? 0) > now - 15_000) return;
  lastTouch.set(projectId, now);
  void redis.zadd("sandbox:activity", now, projectId);
}

const page = (title: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<meta http-equiv="refresh" content="3"></head>
<body style="font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;background:#0b1020;color:#e2e8f0">
<div style="text-align:center"><h2>${title}</h2><p style="color:#94a3b8">${body}</p></div></body></html>`;

proxy.on("error", (err, _req, res) => {
  if (res instanceof http.ServerResponse && !res.headersSent) {
    res.writeHead(502, { "content-type": "text/html" });
    res.end(page("Starting your app…", "The dev server is booting. This page refreshes automatically."));
  } else if ("destroy" in res) {
    res.destroy();
  }
  console.error("[gateway] proxy error:", err.message);
});

const server = http.createServer(async (req, res) => {
  if (req.url === "/__health") {
    res.writeHead(200).end("ok");
    return;
  }
  const slug = slugFromHost(req.headers.host, PREVIEW_DOMAIN);
  if (!slug) {
    res.writeHead(404, { "content-type": "text/html" }).end(page("Unknown preview", "Check the preview URL."));
    return;
  }
  try {
    const route = await resolve(slug);
    if (!route) {
      res.writeHead(404, { "content-type": "text/html" }).end(page("Preview not found", "This project does not exist."));
      return;
    }
    touch(route.projectId);
    proxy.web(req, res, { target: route.target, changeOrigin: false });
  } catch (err) {
    console.error("[gateway]", err);
    res.writeHead(503, { "content-type": "text/html" }).end(page("Preview unavailable", "Retrying…"));
  }
});

// Vite HMR uses WebSockets.
server.on("upgrade", async (req, socket, head) => {
  const slug = slugFromHost(req.headers.host, PREVIEW_DOMAIN);
  const route = slug ? await resolve(slug).catch(() => null) : null;
  if (!route) {
    socket.destroy();
    return;
  }
  touch(route.projectId);
  proxy.ws(req, socket, head, { target: route.target });
});

server.listen(PORT, () => console.log(`[gateway] *.${PREVIEW_DOMAIN} -> sandboxes on :${PORT}`));
