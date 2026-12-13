import { allInRate, covenantViews, type CovenantView, today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { type Ctx, inOrg } from "./context";
import { getDataset } from "./data";

export type Health = "good" | "warn" | "bad" | "flat";

export interface LoanSummary {
  id: string;
  name: string;
  lender: string;
  currency: string;
  facility: number;
  balance: number;
  signedOn: string | null;
  maturity: string;
  rateType: "fixed" | "floating";
  referenceRate: string | null;
  marginPct: number | null;
  fixedRatePct: number | null;
  baseRatePct: number | null;
  ratePct: number | null;
  hedgedPct: number | null;
  hedgeKind: "swap" | "cap" | "none" | null;
  hedgeEndsOn: string | null;
  capStrikePct: number | null;
  amortisation: string;
  frequency: number;
  firstPaymentDate: string | null;
  notes: string | null;
  next: { date: string; amount: number; principal: number; interest: number } | null;
  /** Total due in the next 12 months. */
  next12: number;
  schedule: { date: string; principal: number; interest: number; balance: number }[];
  properties: { id: string; name: string }[];
  conditions: (CovenantView & { health: Health })[];
  health: Health;
  files: number;
}

/** Plain-word state of one bank condition: inside the limit, within 10% of it, or past it. */
export function healthOf(headroom: number | null): Health {
  if (headroom == null) return "flat";
  if (headroom < 0) return "bad";
  if (headroom < 0.1) return "warn";
  return "good";
}
const worst = (hs: Health[]): Health => (hs.includes("bad") ? "bad" : hs.includes("warn") ? "warn" : hs.includes("good") ? "good" : "flat");

export async function loadLoans(ctx: Ctx, onlyId?: string): Promise<LoanSummary[]> {
  const asOf = today();
  const data = await inOrg(ctx, async (tx) => {
    const loans = await tx.execute<{
      id: string; name: string; lender: string; currency: string; facility: number; signed_on: string | null; maturity: string; rate_type: "fixed" | "floating";
      reference_rate: string | null; margin: number | null; fixed: number | null; base: number | null; amort: string;
      hedged: number | null; hedge_kind: "swap" | "cap" | "none" | null; hedge_end: string | null; cap_strike: number | null; freq: number; first: string | null; notes: string | null; files: number;
    }>(sql`
      select l.id, l.name, l.lender, l.currency, l.facility_amount::float8 as facility, l.signed_on::text, l.maturity_date::text as maturity, l.rate_type,
             l.reference_rate, l.margin_pct::float8 as margin, l.fixed_rate_pct::float8 as fixed, l.base_rate_pct::float8 as base,
             l.amortisation_type as amort, l.hedged_pct::float8 as hedged, l.hedge_kind, l.hedge_ends_on::text as hedge_end, l.cap_strike_pct::float8 as cap_strike, l.payment_frequency_months as freq, l.first_payment_date::text as first, l.notes,
             (select count(*)::int from attachment a where a.entity_type = 'loan' and a.entity_id = l.id and a.deleted_at is null) as files
      from loan l where l.deleted_at is null and (${onlyId ?? null}::uuid is null or l.id = ${onlyId ?? null}::uuid) order by l.name`);
    const lines = await tx.execute<{ loan_id: string; date: string; principal: number; interest: number; balance: number }>(sql`
      select loan_id, date::text, principal::float8, interest::float8, closing_balance::float8 as balance
      from loan_schedule_line where kind = 'scheduled' and deleted_at is null and (${onlyId ?? null}::uuid is null or loan_id = ${onlyId ?? null}::uuid) order by date`);
    const props = await tx.execute<{ loan_id: string; id: string; name: string }>(sql`
      select lp.loan_id, p.id, p.name from loan_property lp join property p on p.id = lp.property_id
      where lp.deleted_at is null and p.deleted_at is null order by p.name`);
    return { loans: loans.rows, lines: lines.rows, props: props.rows };
  });
  const cov = covenantViews(await getDataset(ctx.orgId, ctx.userId, asOf));
  const in12 = new Date(`${asOf}T00:00:00Z`);
  in12.setUTCFullYear(in12.getUTCFullYear() + 1);
  const horizon = in12.toISOString().slice(0, 10);
  return data.loans.map((l) => {
    const schedule = data.lines.filter((x) => x.loan_id === l.id).map(({ date, principal, interest, balance }) => ({ date, principal, interest, balance }));
    const past = schedule.filter((x) => x.date <= asOf);
    const future = schedule.filter((x) => x.date > asOf);
    const conditions = cov.filter((c) => c.loanId === l.id).map((c) => ({ ...c, health: healthOf(c.headroom) }));
    const n = future[0];
    return {
      id: l.id, name: l.name, lender: l.lender, currency: l.currency, facility: l.facility,
      balance: past.length ? past.at(-1)!.balance : l.facility,
      signedOn: l.signed_on, maturity: l.maturity, rateType: l.rate_type, referenceRate: l.reference_rate, marginPct: l.margin, fixedRatePct: l.fixed, baseRatePct: l.base,
      ratePct: allInRate({ rateType: l.rate_type, fixedRatePct: l.fixed, marginPct: l.margin, baseRatePct: l.base }),
      hedgedPct: l.hedged, hedgeKind: l.hedge_kind, hedgeEndsOn: l.hedge_end, capStrikePct: l.cap_strike,
      amortisation: l.amort, frequency: l.freq, firstPaymentDate: l.first, notes: l.notes,
      next: n ? { date: n.date, amount: n.principal + n.interest, principal: n.principal, interest: n.interest } : null,
      next12: future.filter((x) => x.date <= horizon).reduce((a, x) => a + x.principal + x.interest, 0),
      schedule,
      properties: data.props.filter((p) => p.loan_id === l.id).map(({ id, name }) => ({ id, name })),
      conditions,
      health: worst(conditions.map((c) => c.health)),
      files: l.files,
    };
  });
}
