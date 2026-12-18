import { anafEnv, authorizeUrl } from "@trackr/domain/anaf";
import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/context";
import { newState, STATE_COOKIE } from "../state";

/** Starts the SPV connection: ANAF asks for the qualified certificate, then returns to /api/anaf/callback. */
export async function GET(req: Request) {
  const ctx = await requireCtx();
  const base = new URL(req.url);
  if (!ctx.canAdmin) return NextResponse.redirect(new URL("/efactura/setup?error=Only+an+owner+or+asset+manager+can+connect+SPV", base));
  const env = anafEnv();
  if (!env.configured) return NextResponse.redirect(new URL("/efactura/setup?error=ANAF_CLIENT_ID+and+ANAF_CLIENT_SECRET+are+not+set+on+this+server", base));
  const { state, cookie } = newState(ctx.orgId);
  const res = NextResponse.redirect(authorizeUrl(state, env));
  res.cookies.set(STATE_COOKIE, cookie, { httpOnly: true, sameSite: "lax", secure: base.protocol === "https:", path: "/api/anaf", maxAge: 600 });
  return res;
}
