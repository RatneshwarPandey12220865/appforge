import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import rawBody from "fastify-raw-body";
import { ZodError } from "zod";
import { env, isProd } from "./config";
import { HttpError } from "./lib/errors";
import { redis } from "./lib/redis";
import { authRoutes } from "./routes/auth";
import { billingRoutes } from "./routes/billing";
import { internalRoutes } from "./routes/internal";
import { projectRoutes } from "./routes/projects";
import { runRoutes } from "./routes/runs";

type Plan = "free" | "pro" | "team";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; email: string; plan: Plan };
    user: { sub: string; email: string; plan: Plan };
  }
}

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export async function buildApp() {
  const app = Fastify({
    logger: env.LOG_PRETTY ? { transport: { target: "pino-pretty" } } : { level: isProd ? "info" : "debug" },
    trustProxy: true,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(cors, { origin: [env.WEB_ORIGIN], credentials: true });
  await app.register(jwt, { secret: env.JWT_SECRET });
  await app.register(rawBody, { global: false, runFirst: true });
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
    redis,
    keyGenerator: (req) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith("Bearer ")) {
        try {
          return `user:${app.jwt.decode<{ sub: string }>(auth.slice(7))?.sub ?? req.ip}`;
        } catch {
          /* fall through */
        }
      }
      return `ip:${req.ip}`;
    },
  });

  app.decorate("authenticate", async (req: FastifyRequest) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new HttpError(401, "Authentication required", "unauthorized");
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: "validation_error", message: "Invalid request", issues: err.issues });
    }
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({ error: err.code ?? "error", message: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    const message = err instanceof Error ? err.message : "Request failed";
    return reply.status(status).send({ error: "error", message: status >= 500 ? "Internal server error" : message });
  });

  app.get("/health", async () => ({ ok: true }));

  await app.register(authRoutes, { prefix: "/auth" });
  await app.register(projectRoutes, { prefix: "/projects" });
  await app.register(runRoutes);
  await app.register(billingRoutes, { prefix: "/billing" });
  await app.register(internalRoutes, { prefix: "/internal" });

  return app;
}
