import { and, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import { paymentRequired } from "../lib/errors";

/** 1 credit = $0.001 of model spend. Prices are USD per million tokens. */
const PRICING: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
const DEFAULT_PRICE = PRICING["claude-opus-5-5"]!;

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

export function creditsForUsage(model: string, usage: TokenUsage): number {
  const p = PRICING[model] ?? DEFAULT_PRICE;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const usd =
    (usage.input_tokens * p.input +
      cacheWrite * p.input * 1.25 +
      cacheRead * p.cacheRead +
      usage.output_tokens * p.output) /
    1_000_000;
  return Math.max(1, Math.ceil(usd * 1000));
}

export const PLANS = {
  free: { maxConcurrentRuns: 1, runsPerHour: 10, minCreditsToStart: 20 },
  pro: { maxConcurrentRuns: 3, runsPerHour: 120, minCreditsToStart: 20 },
  team: { maxConcurrentRuns: 10, runsPerHour: 600, minCreditsToStart: 20 },
} as const;

export const CREDIT_PACKS = {
  starter: { credits: 5_000, priceInr: 499, priceUsd: 6, label: "Starter — 5k credits" },
  builder: { credits: 25_000, priceInr: 1999, priceUsd: 24, label: "Builder — 25k credits" },
  studio: { credits: 100_000, priceInr: 6999, priceUsd: 84, label: "Studio — 100k credits" },
} as const;
export type CreditPack = keyof typeof CREDIT_PACKS;

export async function getBalance(userId: string): Promise<number> {
  const [u] = await db.select({ credits: schema.users.credits }).from(schema.users).where(eq(schema.users.id, userId));
  return u?.credits ?? 0;
}

export async function assertCanStartRun(userId: string, plan: keyof typeof PLANS) {
  const balance = await getBalance(userId);
  if (balance < PLANS[plan].minCreditsToStart) {
    throw paymentRequired(`You need at least ${PLANS[plan].minCreditsToStart} credits to start a run.`);
  }
}

/**
 * Deduct credits atomically. Returns false (and deducts nothing) when the
 * balance is insufficient, which lets the agent loop stop cleanly mid-run.
 */
export async function chargeCredits(userId: string, amount: number, reason: string, runId?: string) {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(schema.users)
      .set({ credits: sql`${schema.users.credits} - ${amount}` })
      .where(and(eq(schema.users.id, userId), gte(schema.users.credits, amount)))
      .returning({ credits: schema.users.credits });
    if (updated.length === 0) {
      // Drain whatever is left so usage is never free, then report exhaustion.
      const [drained] = await tx
        .update(schema.users)
        .set({ credits: 0 })
        .where(eq(schema.users.id, userId))
        .returning({ credits: schema.users.credits });
      await tx.insert(schema.creditLedger).values({ userId, delta: -amount, reason: `${reason} (partial)`, runId });
      return { ok: false as const, balance: drained?.credits ?? 0 };
    }
    await tx.insert(schema.creditLedger).values({ userId, delta: -amount, reason, runId });
    return { ok: true as const, balance: updated[0]!.credits };
  });
}

/** Idempotent grant keyed by an external reference (e.g. Stripe session id). */
export async function grantCredits(userId: string, amount: number, reason: string, externalRef?: string) {
  return db.transaction(async (tx) => {
    if (externalRef) {
      const existing = await tx
        .select({ id: schema.creditLedger.id })
        .from(schema.creditLedger)
        .where(eq(schema.creditLedger.externalRef, externalRef));
      if (existing.length) return false;
    }
    await tx.insert(schema.creditLedger).values({ userId, delta: amount, reason, externalRef });
    await tx
      .update(schema.users)
      .set({ credits: sql`${schema.users.credits} + ${amount}` })
      .where(eq(schema.users.id, userId));
    return true;
  });
}
