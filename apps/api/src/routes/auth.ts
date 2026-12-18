import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { grantCredits } from "../billing/credits";
import { env } from "../config";
import { db, schema } from "../db/client";
import { HttpError } from "../lib/errors";

const RegisterBody = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});
const LoginBody = z.object({ email: z.string().email(), password: z.string().min(1) });

function publicUser(u: typeof schema.users.$inferSelect) {
  return { id: u.id, name: u.name, email: u.email, plan: u.plan, credits: u.credits, createdAt: u.createdAt };
}

export async function authRoutes(app: FastifyInstance) {
  app.post("/register", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const body = RegisterBody.parse(req.body);
    const email = body.email.toLowerCase();
    const existing = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email));
    if (existing.length) throw new HttpError(409, "An account with this email already exists", "email_taken");

    const [user] = await db
      .insert(schema.users)
      .values({ name: body.name, email, passwordHash: await bcrypt.hash(body.password, 11) })
      .returning();
    await grantCredits(user!.id, env.FREE_SIGNUP_CREDITS, "Sign-up bonus", `signup:${user!.id}`);
    const [fresh] = await db.select().from(schema.users).where(eq(schema.users.id, user!.id));
    const token = app.jwt.sign({ sub: fresh!.id, email: fresh!.email, plan: fresh!.plan }, { expiresIn: "7d" });
    return { token, user: publicUser(fresh!) };
  });

  app.post("/login", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const body = LoginBody.parse(req.body);
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, body.email.toLowerCase()));
    if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
      throw new HttpError(401, "Invalid email or password", "invalid_credentials");
    }
    const token = app.jwt.sign({ sub: user.id, email: user.email, plan: user.plan }, { expiresIn: "7d" });
    return { token, user: publicUser(user) };
  });

  app.get("/me", { preHandler: app.authenticate }, async (req) => {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, req.user.sub));
    if (!user) throw new HttpError(401, "Account no longer exists");
    return { user: publicUser(user) };
  });
}
