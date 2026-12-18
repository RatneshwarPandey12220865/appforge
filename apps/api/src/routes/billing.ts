import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CREDIT_PACKS, getBalance, PLANS } from "../billing/credits";
import { billingEnabled, createCheckoutSession, handleStripeWebhook } from "../billing/stripe";
import { db, schema } from "../db/client";

export async function billingRoutes(app: FastifyInstance) {
  app.get("/", { preHandler: app.authenticate }, async (req) => {
    const ledger = await db
      .select()
      .from(schema.creditLedger)
      .where(eq(schema.creditLedger.userId, req.user.sub))
      .orderBy(desc(schema.creditLedger.createdAt))
      .limit(30);
    return {
      balance: await getBalance(req.user.sub),
      plan: req.user.plan,
      limits: PLANS[req.user.plan],
      packs: CREDIT_PACKS,
      ledger,
      checkoutEnabled: billingEnabled(),
    };
  });

  app.post("/checkout", { preHandler: app.authenticate }, async (req) => {
    const { pack } = z.object({ pack: z.enum(["starter", "builder", "studio"]) }).parse(req.body);
    const url = await createCheckoutSession(req.user.sub, req.user.email, pack);
    return { url };
  });

  app.post("/webhook", { config: { rawBody: true } }, async (req) => {
    const sig = req.headers["stripe-signature"];
    return handleStripeWebhook(req.rawBody ?? "", Array.isArray(sig) ? sig[0] : sig);
  });
}
