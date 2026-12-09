import { sql } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { inOrg, requireCtx } from "@/lib/context";
import { loadLoans } from "@/lib/debt";
import { sayer } from "@/lib/i18n";
import { LoanForm } from "../../loan-form";

export default async function EditLoan({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!ctx.canWrite) redirect(`/debt/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const say = sayer(ctx.locale);
  const error = (await searchParams).error;
  const [[loan], properties] = await Promise.all([
    loadLoans(ctx, id),
    inOrg(ctx, async (tx) => (await tx.execute<{ id: string; name: string }>(sql`select id, name from property where deleted_at is null order by name`)).rows),
  ]);
  if (!loan) notFound();
  return (
    <>
      <div className="crumbs"><a href="/debt">{say("Loans", "Credite")}</a> / <a href={`/debt/${id}`}>{loan.name}</a></div>
      <div className="page-head"><div className="grow"><h1>{say("Edit loan", "Editează creditul")}</h1></div></div>
      <LoanForm loan={loan} properties={properties} locale={ctx.locale} error={typeof error === "string" ? error : undefined} />
    </>
  );
}
