import { finishConsent } from "@trackr/domain/bank-feed";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { inOrg, requireCtx } from "@/lib/context";
import { readState } from "../../anaf/state";

/** The bank sends the account holder back here with a one-time code. The first sync starts on the Bank page. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const to = (q: Record<string, string>) => {
    const res = NextResponse.redirect(new URL(`/bank?${new URLSearchParams(q)}`, url));
    res.cookies.delete({ name: "trackr_bank_state", path: "/api/bank" });
    return res;
  };
  const ctx = await requireCtx();
  const saved = readState((await cookies()).get("trackr_bank_state")?.value);
  const code = url.searchParams.get("code");
  if (!saved || saved.state !== url.searchParams.get("state") || saved.orgId !== ctx.orgId) return to({ error: "The connection could not be verified. Start again from this page." });
  if (url.searchParams.get("error") || !code) return to({ error: `The bank did not give access${url.searchParams.get("error_description") ? `: ${url.searchParams.get("error_description")}` : "."}` });
  if (!ctx.canAdmin) return to({ error: "Only an owner or asset manager can connect a bank." });
  try {
    const r = await inOrg(ctx, (tx) => finishConsent(tx, { orgId: ctx.orgId, userId: ctx.userId, name: ctx.userName ?? null }, code));
    return to({ connected: String(r.accounts) });
  } catch (err) {
    return to({ error: err instanceof Error ? err.message : String(err) });
  }
}
