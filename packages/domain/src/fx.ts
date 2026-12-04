/**
 * BNR daily reference rates. The feed gives RON per 1 unit of each currency
 * (per `multiplier` units where stated). Parsing ignores XML namespaces on
 * purpose: BNR has changed the namespace before, and the element names are stable.
 */
import { sql } from "drizzle-orm";
import { schema, type Db } from "@trackr/db";

export interface BnrRate { rateDate: string; currency: string; ronPerUnit: number }

export function parseBnrXml(xml: string): BnrRate[] {
  const out: BnrRate[] = [];
  const cube = /<(?:\w+:)?Cube\s+date="(\d{4}-\d{2}-\d{2})"\s*>([\s\S]*?)<\/(?:\w+:)?Cube>/g;
  const rate = /<(?:\w+:)?Rate\s+([^>]*)>([^<]+)<\/(?:\w+:)?Rate>/g;
  for (const c of xml.matchAll(cube)) {
    for (const r of c[2]!.matchAll(rate)) {
      const attrs = r[1]!;
      const currency = /currency="([A-Z]{3})"/.exec(attrs)?.[1];
      const multiplier = Number(/multiplier="(\d+)"/.exec(attrs)?.[1] ?? 1);
      const value = Number(r[2]!.trim());
      if (!currency || !Number.isFinite(value) || value <= 0) continue;
      out.push({ rateDate: c[1]!, currency, ronPerUnit: value / multiplier });
    }
  }
  return out;
}

export const BNR_DEFAULT_URL = "https://www.bnr.ro/nbrfxrates.xml";

/** Downloads the feed and upserts the rates. Safe to run any number of times a day. */
export async function syncBnrRates(db: Db, url = process.env.BNR_FX_URL ?? BNR_DEFAULT_URL) {
  const res = await fetch(url, { headers: { accept: "application/xml" } });
  if (!res.ok) throw new Error(`BNR feed returned HTTP ${res.status}`);
  const rates = parseBnrXml(await res.text());
  if (!rates.length) throw new Error("BNR feed contained no rates; the format may have changed");
  await db
    .insert(schema.fxRate)
    .values(rates.map((r) => ({ rateDate: r.rateDate, currency: r.currency, ronPerUnit: r.ronPerUnit.toFixed(6), source: "bnr" })))
    .onConflictDoUpdate({
      target: [schema.fxRate.rateDate, schema.fxRate.currency],
      set: { ronPerUnit: sql`excluded.ron_per_unit`, source: sql`excluded.source` },
    });
  return { count: rates.length, date: rates[0]!.rateDate };
}
