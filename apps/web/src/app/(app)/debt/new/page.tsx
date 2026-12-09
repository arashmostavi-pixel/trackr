import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { inOrg, requireCtx } from "@/lib/context";
import { sayer } from "@/lib/i18n";
import { LoanForm } from "../loan-form";

export default async function NewLoan({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/debt");
  const say = sayer(ctx.locale);
  const error = (await searchParams).error;
  const properties = await inOrg(ctx, async (tx) => (await tx.execute<{ id: string; name: string }>(sql`select id, name from property where deleted_at is null order by name`)).rows);
  return (
    <>
      <div className="crumbs"><a href="/debt">{say("Loans", "Credite")}</a></div>
      <div className="page-head"><div className="grow"><h1>{say("Add a loan", "Adaugă un credit")}</h1><p>{say("Copy these from the first pages of the contract. Only the name, bank, amount, final date and rate are needed.", "Copiază-le din primele pagini ale contractului. Sunt necesare doar denumirea, banca, suma, data finală și dobânda.")}</p></div></div>
      <LoanForm properties={properties} locale={ctx.locale} error={typeof error === "string" ? error : undefined} />
    </>
  );
}
