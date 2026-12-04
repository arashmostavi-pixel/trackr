import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { schema } from "@trackr/db";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { twoFactor } from "better-auth/plugins";
import { authDb } from "./db";

function build() {
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build" && secret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be set to at least 32 random characters in production");
  }
  return betterAuth({
    appName: "Trackr",
    // RENDER_EXTERNAL_URL is set by the host; an explicit BETTER_AUTH_URL (custom domain) wins.
    baseURL: process.env.BETTER_AUTH_URL ?? process.env.RENDER_EXTERNAL_URL,
    secret: process.env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(authDb(), {
      provider: "pg",
      schema: {
        user: schema.appUser,
        session: schema.authSession,
        account: schema.authAccount,
        verification: schema.authVerification,
        twoFactor: schema.authTwoFactor,
      },
    }),
    // No self-service sign-up in Phase 1: users are created by an organization owner.
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60 },
    advanced: { database: { generateId: "uuid" } },
    plugins: [twoFactor({ issuer: "Trackr" }), nextCookies()],
  });
}

type Auth = ReturnType<typeof build>;
const g = globalThis as unknown as { __trackrAuth?: Auth };

/** Built on first use so that importing this module never needs a database. */
export function auth(): Auth {
  g.__trackrAuth ??= build();
  return g.__trackrAuth;
}
