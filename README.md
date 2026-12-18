# AppForge — prompt-to-app builder

Type *"build me an expense tracker with login and charts"*. An AI agent writes a complete React app inside an isolated sandbox, installs packages, runs it, and gives you a live preview at `https://<slug>.preview.yourapp.dev`. Keep chatting to change it (*"make the sidebar dark"*). When the build breaks, the agent reads the errors and fixes them on its own. One click deploys to Vercel or exports the code to GitHub.

```
┌──────────────┐   REST + SSE    ┌──────────────┐   BullMQ    ┌──────────────────────────┐
│  Next.js UI  │ ──────────────▶ │  Fastify API │ ──────────▶ │  Agent worker            │
│ chat · Monaco│ ◀────────────── │ auth·billing │             │  Claude tool-use loop    │
│ xterm·iframe │   run events    └──────┬───────┘             │  self-heal · checkpoints │
└──────┬───────┘                        │ Postgres · Redis    └───────────┬──────────────┘
       │ iframe                         │                                 │ dockerode
       ▼                                ▼                                 ▼
┌──────────────────┐  Redis lookup  ┌────────┐               ┌──────────────────────────┐
│ Preview gateway  │ ─────────────▶ │ Redis  │ ◀──registry── │ Sandbox containers       │
│ *.preview.domain │ ───────── proxy (HTTP + HMR websockets) ▶│ Vite dev server, gVisor  │
└──────────────────┘                                          │ CPU/mem/pids limits      │
                                                              └──────────────────────────┘
```

## Features

- **Workspace UI**: chat panel, a Monaco editor with a file tree, an xterm.js terminal and a live preview iframe in resizable panels (desktop and mobile widths).
- **Agent loop**: Claude with tool use: `write_file`, `read_file`, `list_files`, `delete_file`, `run_command`, `get_build_errors` and `search_docs`. Tokens, tool calls, file diffs and terminal output stream to the browser over Server-Sent Events.
- **Self-healing**: when the agent says it is done, the worker type-checks the project and collects Vite compile errors and **browser runtime errors** (the preview iframe reports `window.onerror` back to the editor). Any errors go back to the agent automatically, up to `AGENT_MAX_HEAL_ATTEMPTS` times.
- **Checkpoints and undo**: every AI run and every manual save is a git commit (isomorphic-git). Restoring writes the old tree as a *new* commit, so nothing is ever lost.
- **Credits and metering**: each model call is priced from its token usage (including cache reads) and deducted atomically. Plans cap concurrent runs and runs per hour. Credit packs are sold with Stripe Checkout, and the webhook grants credits idempotently.
- **Deploy and export**: one-click deploy to Vercel through its API, and export to a new GitHub repo through the Git Data API.

## System design notes

| Concern | Approach |
|---|---|
| Sandbox orchestration | `SandboxManager` keeps a **warm pool** of pre-booted containers in Redis (`sandbox:pool`), so binding a project takes about one second. A per-project Redis lock makes `ensure()` safe across API and worker processes. A maintenance job reaps idle sandboxes and refills the pool. |
| Stateless processes | Sandbox handles are serialized into Redis, so any process can exec into any sandbox. The host workspace (plus `.git`) is the source of truth and is **snapshotted to S3/R2** when a sandbox goes idle, then restored on any node. |
| Security isolation | Containers run as non-root, with optional gVisor (`SANDBOX_RUNTIME=runsc`), all capabilities dropped, `no-new-privileges`, CPU, memory and pids limits, and an `internal` Docker network whose only egress is an npm proxy (Verdaccio). Paths from the model are confined to the project root. |
| Wildcard previews | `*.preview.domain` points at the preview gateway, which resolves `preview:<slug>` in Redis and proxies HTTP and Vite HMR websockets. On a miss it asks the API to wake the sandbox, so shared links always work. Caddy terminates wildcard TLS (`infra/Caddyfile`). |
| Streaming | Events are persisted to Postgres (`run_events`) and fanned out over Redis pub/sub. The SSE endpoint replays persisted events, then streams live ones de-duplicated by sequence number, so reconnects and page reloads catch up. |
| Durable runs | Runs execute in BullMQ workers, never in HTTP requests. Stalled jobs are retried on another worker, and the runner resumes from the workspace state. Cancellation is a Redis flag checked every iteration. |
| Cost control | The system prompt is frozen and the tool order is deterministic, so prompt caching works (top-level `cache_control`). Context is the file tree plus only the most relevant files within a character budget. Earlier turns are replayed as plain text, not full tool transcripts. Per-plan quotas and credit checks run before a run starts and stop a run cleanly when credits run out. |

## Tech stack

**Frontend**: Next.js 15, React 19, TypeScript, Tailwind, shadcn-style UI components, Monaco Editor, xterm.js, react-resizable-panels.
**Backend**: Node.js, Fastify 5, Anthropic SDK (Claude tool use), BullMQ, Drizzle ORM, PostgreSQL, Redis, dockerode, isomorphic-git, Stripe, Octokit.
**Infra**: Docker (sandbox image, service images), docker-compose, Verdaccio npm proxy, Caddy, GitHub Actions.

## Getting started

```bash
cp .env.example .env            # set ANTHROPIC_API_KEY (or run `ant auth login`)
docker compose up -d postgres redis
npm install
npm run db:migrate
npm run dev:api                 # http://localhost:4000
npm run dev:worker              # agent worker
npm run dev:gateway             # previews on http://<slug>.preview.localhost:8080
npm run dev:web                 # http://localhost:3000
```

By default `SANDBOX_DRIVER=local` runs each project as a local Vite process, which is fine for development but **not isolated**. For real isolation, build the sandbox image and switch to the Docker driver:

```bash
docker build -f docker/sandbox.Dockerfile -t appforge/sandbox:latest .
docker network create --internal appforge-sandbox
# .env: SANDBOX_DRIVER=docker (optionally SANDBOX_RUNTIME=runsc for gVisor)
```

Or run the whole stack with `docker compose up --build`.

### Optional integrations

| Feature | Variables |
|---|---|
| Stripe credit packs | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (webhook → `POST /billing/webhook`) |
| S3/R2 snapshots | `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` |
| Vercel deploys | `VERCEL_TOKEN` (or paste a token in the Deploy tab) |

## Project layout

```
apps/
  api/               Fastify API + BullMQ worker
    src/agent/       agent loop, tools, prompts, context selection, docs index
    src/sandbox/     drivers (docker, local), warm pool manager, snapshots
    src/versioning/  git checkpoints
    src/billing/     credits ledger, plans, Stripe
    src/deploy/      Vercel + GitHub export
    src/realtime/    run events (Postgres + Redis pub/sub)
  web/               Next.js workspace UI
  preview-gateway/   wildcard reverse proxy for previews
templates/react-vite the starting point for every generated app
docker/              sandbox image + dev-server bootstrap
```

## Scripts

`npm run typecheck`, `npm test`, `npm run build`, `npm run db:generate` (after schema changes).

## License

MIT
