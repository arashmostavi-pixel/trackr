import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** The OAuth state travels in a signed, short-lived cookie, so the callback can prove it started here. */
const key = () => process.env.BETTER_AUTH_SECRET ?? "dev-only-secret";
const sign = (v: string) => createHmac("sha256", key()).update(v).digest("base64url");

export const STATE_COOKIE = "trackr_anaf_state";

export function newState(orgId: string) {
  const state = randomBytes(24).toString("base64url");
  const value = `${orgId}.${state}`;
  return { state, cookie: `${value}.${sign(value)}` };
}

export function readState(cookie: string | undefined): { orgId: string; state: string } | null {
  const [orgId, state, mac] = (cookie ?? "").split(".");
  if (!orgId || !state || !mac) return null;
  const expect = Buffer.from(sign(`${orgId}.${state}`));
  const got = Buffer.from(mac);
  return expect.length === got.length && timingSafeEqual(expect, got) ? { orgId, state } : null;
}
