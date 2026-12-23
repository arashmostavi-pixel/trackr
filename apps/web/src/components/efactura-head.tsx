import Link from "next/link";
import type { Locale } from "@/lib/i18n";
import { sayer } from "@/lib/i18n";

export type EfacturaTab = "overview" | "invoices" | "received" | "setup";

/** Title, the e-Factura sections and the environment it talks to. */
export function EfacturaHead({ tab, locale, title, lede, environment, connected, actions, counts }: {
  tab: EfacturaTab; locale: Locale; title: string; lede: string; environment: "test" | "prod"; connected: boolean;
  actions?: React.ReactNode; counts?: { invoices?: number; received?: number };
}) {
  const say = sayer(locale);
  const tabs: { key: EfacturaTab; href: string; label: string; n?: number }[] = [
    { key: "overview", href: "/efactura", label: say("Overview", "Pe scurt") },
    { key: "invoices", href: "/efactura/invoices", label: say("Issued invoices", "Facturi emise"), n: counts?.invoices },
    { key: "received", href: "/efactura/received", label: say("Supplier invoices", "Facturi primite"), n: counts?.received },
    { key: "setup", href: "/efactura/setup", label: say("Setup", "Configurare") },
  ];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p>{lede}</p>
        </div>
        <div className="grow" />
        <div className="bar">
          <span className={`badge ${connected ? (environment === "prod" ? "good" : "info") : ""}`} title={say("Where invoices go", "Unde ajung facturile")}>
            {connected ? (environment === "prod" ? say("SPV: production", "SPV: producție") : say("SPV: test environment", "SPV: mediu de test")) : say("SPV not connected", "SPV neconectat")}
          </span>
          {actions}
        </div>
      </div>
      <nav className="tabs" aria-label="e-Factura">
        {tabs.map((t) => (
          <Link key={t.key} href={t.href} className={t.key === tab ? "on" : undefined} aria-current={t.key === tab ? "page" : undefined}>
            {t.label}{t.n ? <span className="tab-n">{t.n}</span> : null}
          </Link>
        ))}
      </nav>
    </>
  );
}

/** Banners from ?saved=…, ?error=… and the like, in one place. */
export function EfacturaNotices({ sp, locale }: { sp: Record<string, string | string[] | undefined>; locale: Locale }) {
  const say = sayer(locale);
  const v = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : null);
  const ok: string[] = [];
  if (v("saved")) ok.push(say("Saved.", "Salvat."));
  if (v("prepared")) ok.push(say(`${v("prepared")} draft ${v("prepared") === "1" ? "invoice" : "invoices"} prepared${v("skipped") && v("skipped") !== "0" ? `; ${v("skipped")} ${v("skipped") === "1" ? "lease" : "leases"} skipped` : ""}. Check them, then issue.`, `${v("prepared")} ciorne pregătite${v("skipped") && v("skipped") !== "0" ? `; ${v("skipped")} contracte sărite` : ""}. Verificați-le, apoi emiteți.`));
  if (v("issued") && v("issued") !== "0") ok.push(say(`${v("issued")} ${v("issued") === "1" ? "invoice" : "invoices"} issued. The 5-working-day clock to ANAF has started.`, `${v("issued") === "1" ? "1 factură emisă" : `${v("issued")} facturi emise`}. Termenul de 5 zile lucrătoare pentru ANAF a început.`));
  if (v("sent") && v("sent") !== "0") ok.push(say(`${v("sent")} ${v("sent") === "1" ? "invoice" : "invoices"} sent to ANAF. Their status updates within minutes.`, `${v("sent") === "1" ? "1 factură trimisă" : `${v("sent")} facturi trimise`} la ANAF. Starea se actualizează în câteva minute.`));
  if (v("valid")) ok.push(say("ANAF's validator found no errors.", "Validatorul ANAF nu a găsit erori."));
  if (v("refreshed")) {
    const [a, r, f] = (v("refreshed") ?? "0.0.0").split(".");
    ok.push(say(`Checked with ANAF: ${a} accepted, ${r} rejected, ${f} new supplier invoices.`, `Verificat la ANAF: ${a} acceptate, ${r} respinse, ${f} facturi noi de la furnizori.`));
  }
  if (v("booked")) ok.push(say("Booked as a cost.", "Înregistrată ca și cost."));
  if (v("ignored")) ok.push(say("Set aside.", "Pusă deoparte."));
  if (v("restored")) ok.push(say("Back on the list to book.", "Înapoi în lista de înregistrat."));
  if (v("cancelled")) ok.push(say("Drafts cancelled.", "Ciorne anulate."));
  if (v("storno")) ok.push(say("Storno drafted. Check it, then issue and send it.", "Storno pregătit. Verificați-l, apoi emiteți-l și trimiteți-l."));
  if (v("checked")) ok.push(say(`Filled from ANAF's register: ${v("checked")}.`, `Completat din registrul ANAF: ${v("checked")}.`));
  if (v("connected")) ok.push(say(`Connected to SPV.${v("reach") ? ` Reachable: ${v("reach")}.` : ""}`, `Conectat la SPV.${v("reach") ? ` Accesibile: ${v("reach")}.` : ""}`));
  if (v("disconnected")) ok.push(say("Disconnected. Nerva has forgotten the tokens.", "Deconectat. Nerva a șters tokenurile."));
  return (
    <>
      {ok.map((m) => <div key={m} className="notice ok" role="status">{m}</div>)}
      {v("prepared") && v("why") && <div className="notice warn" role="note">{say("Skipped.", "Sărite.")} {v("why")}</div>}
      {v("noreach") && <div className="notice" role="note">{say(`The certificate has no SPV rights for: ${v("noreach")}. Add them in SPV or connect with the right certificate.`, `Certificatul nu are drepturi SPV pentru: ${v("noreach")}. Adăugați-le în SPV sau conectați-vă cu certificatul potrivit.`)}</div>}
      {v("error") && <div className="notice err" role="alert">{v("error")}{/^[0-9a-f-]{36}$/i.test(v("failed") ?? "") && <> <Link className="link" href={`/efactura/invoices/${v("failed")}`}>{say("Open this draft", "Deschide ciorna")}</Link></>}</div>}
    </>
  );
}
