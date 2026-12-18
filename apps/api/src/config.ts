import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default("http://localhost:3000"),
  JWT_SECRET: z.string().min(16).default("dev-only-secret-change-me"),
  INTERNAL_TOKEN: z.string().default("dev-internal-token"),

  DATABASE_URL: z.string().default("postgres://appforge:appforge@localhost:5432/appforge"),
  REDIS_URL: z.string().default("redis://localhost:6379"),

  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  AGENT_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("high"),
  AGENT_MAX_ITERATIONS: z.coerce.number().default(40),
  AGENT_MAX_HEAL_ATTEMPTS: z.coerce.number().default(3),
  AGENT_CONTEXT_CHAR_BUDGET: z.coerce.number().default(60_000),

  SANDBOX_DRIVER: z.enum(["docker", "local"]).default("local"),
  SANDBOX_IMAGE: z.string().default("appforge/sandbox:latest"),
  SANDBOX_RUNTIME: z.string().optional(),
  SANDBOX_NETWORK: z.string().default("appforge-sandbox"),
  SANDBOX_CPUS: z.coerce.number().default(1),
  SANDBOX_MEMORY_MB: z.coerce.number().default(1024),
  WORKSPACES_DIR: z.string().default("./.workspaces"),
  TEMPLATES_DIR: z.string().default("../../templates"),
  WARM_POOL_SIZE: z.coerce.number().default(2),
  SANDBOX_IDLE_MINUTES: z.coerce.number().default(15),

  PREVIEW_DOMAIN: z.string().default("preview.localhost:8080"),
  PREVIEW_PROTOCOL: z.enum(["http", "https"]).default("http"),

  S3_BUCKET: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),

  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  FREE_SIGNUP_CREDITS: z.coerce.number().default(2000),

  VERCEL_TOKEN: z.string().optional(),
  VERCEL_TEAM_ID: z.string().optional(),

  LOG_PRETTY: bool,
});

export type Env = z.infer<typeof EnvSchema>;

function load(): Env {
  // Treat empty strings in .env as "unset" so optional values stay undefined.
  const raw = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""),
  );
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}

export const env = load();

export const isProd = env.NODE_ENV === "production";

export function previewUrlFor(slug: string): string {
  return `${env.PREVIEW_PROTOCOL}://${slug}.${env.PREVIEW_DOMAIN}`;
}
