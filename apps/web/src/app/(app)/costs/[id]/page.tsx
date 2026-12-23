import { schema } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { inOrg, requireCtx } from "@/lib/context";
import { sayer } from "@/lib/i18n";
import { CostForm } from "../form";

export default async function CostPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const say = sayer(ctx.locale);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [hit] = await inOrg(ctx, (tx) => tx.select({ id: schema.expense.id }).from(schema.expense).where(and(eq(schema.expense.id, id), isNull(schema.expense.deletedAt))));
  if (!hit) notFound();
  const sp = await searchParams;
  return (
    <>
      <div className="crumbs"><Link href="/costs">{say("Costs", "Costuri")}</Link> /</div>
      <div className="page-head"><div><h1>{say("Cost", "Cost")}</h1></div></div>
      <CostForm ctx={ctx} id={id} error={typeof sp.error === "string" ? sp.error : null} />
    </>
  );
}
