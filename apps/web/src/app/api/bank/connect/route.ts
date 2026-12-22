import { feedEnv, listBanks, startConsent } from "@trackr/domain/bank-feed";
import { NextResponse } from "next/server";
import { requireCtx } from "@/lib/context";
import { newState } from "../../anaf/state";

const BANK_STATE = "trackr_bank_state";

/** Starts a live bank connection: the chosen bank asks for approval, then returns to /api/bank/callback. */
export async function GET(req: Request) {
  const ctx = await requireCtx();
  const url = new URL(req.url);
  const back = (error: string) => NextResponse.redirect(new URL(`/bank?${new URLSearchParams({ error })}`, url));
  if (!ctx.canAdmin) return back("Only an owner or asset manager can connect a bank.");
  const env = feedEnv();
  if (!env.configured) return back(env.problem ?? "ENABLEBANKING_APP_ID and ENABLEBANKING_PRIVATE_KEY are not set on this server.");
  try {
    const bank = (await listBanks("RO", env)).find((b) => b.name === url.searchParams.get("bank"));
    if (!bank) return back("Choose a bank from the list.");
    const { state, cookie } = newState(ctx.orgId);
    const res = NextResponse.redirect(await startConsent({ bank, state, language: ctx.locale }, env));
    res.cookies.set(BANK_STATE, cookie, { httpOnly: true, sameSite: "lax", secure: url.protocol === "https:", path: "/api/bank", maxAge: 1800 });
    return res;
  } catch (err) {
    return back(err instanceof Error ? err.message : String(err));
  }
}
