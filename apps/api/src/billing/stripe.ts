import Stripe from "stripe";
import { env } from "../config";
import { badRequest } from "../lib/errors";
import { CREDIT_PACKS, type CreditPack, grantCredits } from "./credits";

const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null;

export function billingEnabled() {
  return stripe !== null;
}

export async function createCheckoutSession(userId: string, email: string, pack: CreditPack) {
  if (!stripe) throw badRequest("Billing is not configured on this server");
  const p = CREDIT_PACKS[pack];
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    customer_email: email,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: p.priceUsd * 100,
          product_data: { name: `AppForge ${p.label}` },
        },
      },
    ],
    metadata: { userId, pack, credits: String(p.credits) },
    success_url: `${env.WEB_ORIGIN}/billing?status=success`,
    cancel_url: `${env.WEB_ORIGIN}/billing?status=cancelled`,
  });
  return session.url;
}

/** Verify the webhook signature and grant credits exactly once per session. */
export async function handleStripeWebhook(rawBody: Buffer | string, signature: string | undefined) {
  if (!stripe || !env.STRIPE_WEBHOOK_SECRET) throw badRequest("Billing is not configured");
  if (!signature) throw badRequest("Missing stripe-signature header");
  const event = stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId = session.metadata?.userId;
    const credits = Number(session.metadata?.credits ?? 0);
    if (userId && credits > 0 && session.payment_status === "paid") {
      await grantCredits(userId, credits, `Purchased ${session.metadata?.pack} pack`, session.id);
    }
  }
  return { received: true };
}
