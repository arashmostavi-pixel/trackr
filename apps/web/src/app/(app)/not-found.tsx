import Link from "next/link";
import { requireCtx } from "@/lib/context";
import { sayer } from "@/lib/i18n";

/** A record that does not exist, or that belongs to someone else: the page says the same for both. */
export default async function NotFound() {
  const say = sayer((await requireCtx()).locale);
  return (
    <>
      <div className="page-head"><div><h1>{say("This page does not exist", "Această pagină nu există")}</h1><p>{say("The record may have been deleted, or the link is incomplete.", "Înregistrarea a fost poate ștearsă sau linkul este incomplet.")}</p></div></div>
      <div className="bar"><Link className="btn primary" href="/">{say("Portfolio overview", "Sinteza portofoliului")}</Link><Link className="btn" href="/properties">{say("Properties", "Proprietăți")}</Link><Link className="btn" href="/tenants">{say("Tenants", "Chiriași")}</Link></div>
    </>
  );
}
