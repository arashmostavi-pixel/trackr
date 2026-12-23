import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCtx } from "@/lib/context";
import { sayer } from "@/lib/i18n";
import { CostForm } from "../form";

export default async function NewCostPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  return (
    <>
      <div className="crumbs"><Link href="/costs">{say("Costs", "Costuri")}</Link> /</div>
      <div className="page-head"><div><h1>{say("Record a cost", "Înregistrează un cost")}</h1></div></div>
      {sp.saved && <div className="notice ok" role="status">{say("Recorded. Add the next one.", "Înregistrat. Adaugă următorul.")}</div>}
      <CostForm ctx={ctx} propertyId={typeof sp.property === "string" ? sp.property : null} error={typeof sp.error === "string" ? sp.error : null} />
    </>
  );
}
