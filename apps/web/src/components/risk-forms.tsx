/** The Risks tab's section links, assumption forms and method note. */
import { DEFAULT_REFI, type RefiParams, STRESS_PRESETS, type StressParams } from "@trackr/domain";
import Link from "next/link";
import { num } from "@/lib/format";
import { type Locale, sayer } from "@/lib/i18n";
import { riskParams, type StressKey } from "@/lib/risk-params";
import { saveRenewalStageAction } from "@/app/(app)/risk/actions";
import { STAGES } from "@/components/risk-view";
import type { PlanItem } from "@trackr/domain";

/** Where a renewal stands, recorded in one click from the action plan. */
export function StageForm({ item, locale, back }: { item: Pick<PlanItem, "leaseId" | "stage" | "title">; locale: Locale; back: string }) {
  const say = sayer(locale);
  if (!item.leaseId) return null;
  return (
    <form action={saveRenewalStageAction} className="stage-form">
      <input type="hidden" name="leaseId" value={item.leaseId} />
      <input type="hidden" name="back" value={back} />
      <label className="muted small" htmlFor={`stage-${item.leaseId}`}>{say("Renewal", "Reînnoire")}</label>
      <select id={`stage-${item.leaseId}`} name="stage" defaultValue={item.stage ?? "none"} aria-label={say(`Renewal stage for ${item.title}`, `Stadiul reînnoirii pentru ${item.title}`)}>
        {STAGES.map((st) => <option key={st.key} value={st.key}>{st[locale]}</option>)}
      </select>
      <button className="btn sm" type="submit">{say("Save", "Salvează")}</button>
    </form>
  );
}

type SP = Record<string, string | string[] | undefined>;

export function RiskTabsNav({ locale, withHeat, noPlan, extra }: { locale: Locale; withHeat?: boolean; noPlan?: boolean; extra?: { href: string; label: string }[] }) {
  const say = sayer(locale);
  const links = [
    ...(noPlan ? [] : [{ href: "#plan", label: say("Action plan", "Plan de acțiune") }]),
    ...(withHeat ? [{ href: "#heat", label: say("Properties", "Proprietăți") }] : []),
    ...(extra ?? []),
    { href: "#leverage", label: say("Leverage", "Îndatorare") },
    { href: "#refinancing", label: say("Refinancing", "Refinanțare") },
    { href: "#rates", label: say("Rates", "Dobânzi") },
    { href: "#income", label: say("Income", "Venituri") },
    { href: "#asset", label: say("Assets", "Active") },
    { href: "#physical", label: say("Physical", "Risc fizic") },
    { href: "#stress", label: say("Stress test", "Test de stres") },
    { href: "#method", label: say("Method", "Metodă") },
  ];
  return (
    <nav className="tabs" aria-label={say("Sections", "Secțiuni")}>
      {links.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}
    </nav>
  );
}

const pctIn = (v: number) => num(v * 100, "en", 2).replace(/\.?0+$/, "");
const hidden = (sp: SP, keys: string[]) =>
  keys.map((k) => {
    const v = sp[k];
    const s = Array.isArray(v) ? v[0] : v;
    return s ? <input key={k} type="hidden" name={k} value={s} /> : null;
  });

/** The refinancing test's four assumptions, kept in the page address. */
export function RefiForm({ locale, refi, sp }: { locale: Locale; refi: RefiParams; sp: SP }) {
  const say = sayer(locale);
  const changed = refi.rateUp !== DEFAULT_REFI.rateUp || refi.maxLtv !== DEFAULT_REFI.maxLtv || refi.minIcr !== DEFAULT_REFI.minIcr || refi.minDebtYield !== DEFAULT_REFI.minDebtYield;
  return (
    <form method="get" action="#refinancing" style={{ marginTop: 14 }}>
      <h3 className="sub-h">{say("Refinancing test", "Testul de refinanțare")}</h3>
      <p className="muted small" style={{ marginTop: 0 }}>{say("A new loan is the lowest of: value x maximum LTV, NOI / (minimum ICR x rate), and NOI / minimum debt yield. The rate is today's rate plus the rise below.", "Un credit nou este cel mai mic dintre: valoare x LTV maxim, NOI / (ICR minim x dobândă) și NOI / randamentul minim al datoriei. Dobânda este cea de azi plus creșterea de mai jos.")}</p>
      {hidden(sp, ["s", "rf", "vf", "rr", "cr"])}
      <div className="assume">
        <label className="field"><span>{say("Rate rise, points", "Creștere dobândă, puncte")}</span><input type="text" inputMode="decimal" name="ru" defaultValue={pctIn(refi.rateUp)} /></label>
        <label className="field"><span>{say("Maximum LTV %", "LTV maxim %")}</span><input type="text" inputMode="decimal" name="ml" defaultValue={pctIn(refi.maxLtv)} /></label>
        <label className="field"><span>{say("Minimum ICR", "ICR minim")}</span><input type="text" inputMode="decimal" name="mi" defaultValue={String(refi.minIcr)} /></label>
        <label className="field"><span>{say("Minimum debt yield %", "Randament minim datorie %")}</span><input type="text" inputMode="decimal" name="md" defaultValue={pctIn(refi.minDebtYield)} /></label>
      </div>
      <div className="bar" style={{ marginTop: 10 }}>
        <button className="btn" type="submit">{say("Recalculate", "Recalculează")}</button>
        {changed && <Link className="btn" href={`${riskParams(sp).query({ ru: "", ml: "", mi: "", md: "" })}#refinancing`}>{say("Back to Nerva's defaults", "Revino la valorile Nerva")}</Link>}
      </div>
    </form>
  );
}

/** Two presets and custom values for the stress test. */
export function StressForm({ locale, stressKey, stress, sp }: { locale: Locale; stressKey: StressKey; stress: StressParams; sp: SP }) {
  const say = sayer(locale);
  const q = riskParams(sp).query;
  const preset = (k: "moderate" | "severe") => STRESS_PRESETS[k];
  const describe = (p: StressParams) => say(
    `Rent falls ${pctIn(p.rentFall)}%, value falls ${pctIn(p.valueFall)}%, rates rise ${pctIn(p.rateRise)} percentage point${p.rateRise === 0.01 ? "" : "s"}, costs rise ${pctIn(p.costRise)}%.`,
    `Chiria scade cu ${pctIn(p.rentFall)}%, valoarea cu ${pctIn(p.valueFall)}%, dobânzile cresc cu ${pctIn(p.rateRise)} ${p.rateRise === 0.01 ? "punct procentual" : "puncte procentuale"}, costurile cu ${pctIn(p.costRise)}%.`,
  );
  return (
    <>
      <h3 className="sub-h">{say("Scenario", "Scenariu")}</h3>
      <div className="tabs" style={{ position: "static", padding: 0 }}>
        <Link className={stressKey === "moderate" ? "on" : undefined} href={`${q({ s: "moderate", rf: "", vf: "", rr: "", cr: "" })}#stress`}>{say("Moderate", "Moderat")}</Link>
        <Link className={stressKey === "severe" ? "on" : undefined} href={`${q({ s: "severe", rf: "", vf: "", rr: "", cr: "" })}#stress`}>{say("Severe", "Sever")}</Link>
        <Link className={stressKey === "custom" ? "on" : undefined} href={`${q({ s: "custom" })}#stress`}>{say("Custom", "Personalizat")}</Link>
      </div>
      <p className="muted small">{stressKey === "custom" ? describe(stress) : describe(preset(stressKey))}</p>
      <form method="get" action="#stress">
        {hidden(sp, ["ru", "ml", "mi", "md"])}
        <input type="hidden" name="s" value="custom" />
        <div className="assume">
          <label className="field"><span>{say("Rent falls %", "Chiria scade %")}</span><input type="text" inputMode="decimal" name="rf" defaultValue={pctIn(stress.rentFall)} /></label>
          <label className="field"><span>{say("Value falls %", "Valoarea scade %")}</span><input type="text" inputMode="decimal" name="vf" defaultValue={pctIn(stress.valueFall)} /></label>
          <label className="field"><span>{say("Rates rise, points", "Dobânzile cresc, puncte")}</span><input type="text" inputMode="decimal" name="rr" defaultValue={pctIn(stress.rateRise)} /></label>
          <label className="field"><span>{say("Costs rise %", "Costurile cresc %")}</span><input type="text" inputMode="decimal" name="cr" defaultValue={pctIn(stress.costRise)} /></label>
        </div>
        <div className="bar" style={{ marginTop: 10 }}><button className="btn" type="submit">{say("Run the scenario", "Rulează scenariul")}</button></div>
      </form>
      <p className="muted small">{say("The presets are Nerva's, not a supervisor's. Rates reprice only on floating debt without a swap or cap.", "Scenariile predefinite sunt ale Nerva, nu ale unei autorități. Dobânzile se schimbă doar pe datoria variabilă fără swap sau cap.")}</p>
    </>
  );
}

const SOURCES: { en: string; ro: string; href: string }[] = [
  { en: "ECB Banking Supervision: refinancing risk of bullet commercial real estate loans (2025)", ro: "BCE Supravegherea bancară: riscul de refinanțare al creditelor imobiliare comerciale bullet (2025)", href: "https://www.bankingsupervision.europa.eu/press/supervisory-newsletters/newsletter/2025/html/ssm.nl251120.en.html" },
  { en: "ESRB Recommendation 2022/9 on vulnerabilities in commercial real estate", ro: "Recomandarea CERS 2022/9 privind vulnerabilitățile imobiliarelor comerciale", href: "https://www.esrb.europa.eu/pub/pdf/recommendations/esrb.recommendation221201.cre~65c7b70017.en.pdf" },
  { en: "EU Energy Performance of Buildings Directive 2024/1275", ro: "Directiva UE privind performanța energetică a clădirilor 2024/1275", href: "https://energy.ec.europa.eu/topics/energy-efficiency/energy-performance-buildings/energy-performance-buildings-directive_en" },
  { en: "Law 212/2022 on reducing the seismic risk of buildings", ro: "Legea 212/2022 privind reducerea riscului seismic al clădirilor", href: "https://legislatie.just.ro/Public/DetaliiDocument/257526" },
  { en: "MSCI: tenant default risk in real estate portfolios", ro: "MSCI: riscul de neplată al chiriașilor în portofoliile imobiliare", href: "https://www.msci.com/research-and-insights/blog-post/getting-the-full-picture-on-tenant-default-risk-in-real-estate" },
];

export function Method({ locale }: { locale: Locale }) {
  const say = sayer(locale);
  return (
    <section id="method" className="risk-section">
      <h2>{say("How this is measured", "Cum se măsoară")}</h2>
      <div className="card">
        <p style={{ marginTop: 0 }}>{say(
          "Every figure is a formula over the data in Nerva, and every colour is a fixed limit printed beside it. Nothing is estimated by a model. A missing input shows as no data, never as fine. Limits follow common lender practice and the sources below; a bank's own covenants in the loan contract always come first.",
          "Fiecare cifră este o formulă aplicată datelor din Nerva, iar fiecare culoare o limită fixă afișată alături. Nimic nu este estimat de un model. O dată lipsă apare ca fără date, niciodată ca în regulă. Limitele urmează practica obișnuită a creditorilor și sursele de mai jos; condițiile din contractul de credit al băncii au întotdeauna prioritate.",
        )}</p>
        <ul className="small">
          {SOURCES.map((s) => <li key={s.href}><a className="link" href={s.href} target="_blank" rel="noreferrer">{s[locale]}</a></li>)}
        </ul>
      </div>
    </section>
  );
}
