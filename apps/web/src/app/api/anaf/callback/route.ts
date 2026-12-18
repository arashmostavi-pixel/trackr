import { schema } from "@trackr/db";
import { exchangeCode, listMessages, readEfacturaSettings, saveTokens } from "@trackr/domain/anaf";
import { cuiDigits } from "@trackr/domain/efactura";
import { isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { inOrg, requireCtx } from "@/lib/context";
import { readState, STATE_COOKIE } from "../state";

/**
 * ANAF sends the certificate holder back here with a one-time code. Trackr exchanges it for
 * tokens, encrypts and stores them, and tries one read call to show which companies it can reach.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const to = (q: Record<string, string>) => {
    const res = NextResponse.redirect(new URL(`/efactura/setup?${new URLSearchParams(q)}`, url));
    res.cookies.delete({ name: STATE_COOKIE, path: "/api/anaf" });
    return res;
  };
  const ctx = await requireCtx();
  const saved = readState((await cookies()).get(STATE_COOKIE)?.value);
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error")) return to({ error: `ANAF: ${url.searchParams.get("error_description") ?? url.searchParams.get("error")}` });
  if (!saved || saved.state !== url.searchParams.get("state") || saved.orgId !== ctx.orgId || !code) return to({ error: "The connection could not be verified. Start again from this page." });
  if (!ctx.canAdmin) return to({ error: "Only an owner or asset manager can connect SPV." });
  try {
    const reach = await inOrg(ctx, async (tx) => {
      const log = { tx, orgId: ctx.orgId };
      const tokens = await exchangeCode(code, log);
      await saveTokens(tx, ctx.orgId, ctx.userId, tokens, ctx.userName ?? ctx.userId);
      const settings = await readEfacturaSettings(tx);
      const entities = await tx.select().from(schema.legalEntity).where(isNull(schema.legalEntity.deletedAt));
      const ok: string[] = [];
      const no: string[] = [];
      for (const e of entities) {
        const cif = cuiDigits(e.taxId);
        if (!cif) continue;
        try {
          await listMessages({ token: tokens.access, environment: settings.environment, cif, days: 1 }, log);
          ok.push(e.name);
        } catch {
          no.push(e.name);
        }
      }
      return { ok, no };
    });
    return to({ connected: "1", reach: reach.ok.join(", "), noreach: reach.no.join(", ") });
  } catch (err) {
    return to({ error: err instanceof Error ? err.message : String(err) });
  }
}
