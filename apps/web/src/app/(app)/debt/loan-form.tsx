import Link from "next/link";
import type { LoanSummary } from "@/lib/debt";
import { ACCEPT } from "@/lib/files";
import { sayer, type Locale } from "@/lib/i18n";
import { saveLoanAction } from "./actions";

/** One short form in plain words. Advanced fields sit under "More details". */
export function LoanForm({ loan, properties, locale, error }: { loan?: LoanSummary; properties: { id: string; name: string }[]; locale: Locale; error?: string }) {
  const say = sayer(locale);
  const linked = new Set(loan?.properties.map((p) => p.id) ?? []);
  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="field">
      <span>{label}</span>
      {input}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
  return (
    <form action={saveLoanAction} className="card" style={{ maxWidth: 880 }}>
      {error && <div className="notice err" role="alert">{error}</div>}
      {loan && <input type="hidden" name="id" value={loan.id} />}
      <h2 style={{ marginTop: 0 }}>{say("The basics", "Datele de bază")}</h2>
      <div className="form-grid">
        {field(say("Name", "Denumire"), <input type="text" name="name" required defaultValue={loan?.name} placeholder={say("For example BT loan, Office Tower", "De exemplu Credit BT, Office Tower")} />)}
        {field(say("Bank", "Banca"), <input type="text" name="lender" required defaultValue={loan?.lender} placeholder="Banca Transilvania" />)}
        {field(say("Amount borrowed", "Suma împrumutată"), <input type="text" name="facilityAmount" required inputMode="decimal" defaultValue={loan?.facility} placeholder="1.000.000" />)}
        {field(say("Currency", "Valuta"), (
          <select name="currency" defaultValue={loan?.currency ?? "EUR"}><option>EUR</option><option>RON</option></select>
        ))}
        {field(say("Signed on", "Data semnării"), <input type="date" name="signedOn" defaultValue={loan?.signedOn ?? ""} />)}
        {field(say("Final repayment date", "Data ultimei rate"), <input type="date" name="maturityDate" required defaultValue={loan?.maturity} />)}
      </div>

      <h2>{say("Interest", "Dobânda")}</h2>
      <div className="form-grid">
        {field(say("Type of rate", "Tip de dobândă"), (
          <select name="rateType" defaultValue={loan?.rateType ?? "floating"}>
            <option value="floating">{say("Variable: margin plus EURIBOR or ROBOR", "Variabilă: marjă plus EURIBOR sau ROBOR")}</option>
            <option value="fixed">{say("Fixed", "Fixă")}</option>
          </select>
        ))}
        {field(say("Bank margin %", "Marja băncii %"), <input type="text" name="marginPct" inputMode="decimal" defaultValue={loan?.marginPct ?? ""} placeholder="2,75" />, say("For a variable rate", "Pentru dobândă variabilă"))}
        {field(say("Reference rate", "Indice de referință"), (
          <select name="referenceRate" defaultValue={loan?.referenceRate ?? "EURIBOR 3M"}>
            {["EURIBOR 1M", "EURIBOR 3M", "EURIBOR 6M", "ROBOR 3M", "ROBOR 6M", "IRCC"].map((r) => <option key={r}>{r}</option>)}
          </select>
        ))}
        {field(say("Its current value %", "Valoarea actuală %"), <input type="text" name="baseRatePct" inputMode="decimal" defaultValue={loan?.baseRatePct ?? ""} placeholder="2,10" />, say("Update it when the bank changes it", "Actualizează când se schimbă"))}
        {field(say("Fixed rate %", "Dobândă fixă %"), <input type="text" name="fixedRatePct" inputMode="decimal" defaultValue={loan?.fixedRatePct ?? ""} placeholder="6,50" />, say("For a fixed rate", "Pentru dobândă fixă"))}
      </div>

      <h2>{say("Interest-rate hedge", "Acoperirea dobânzii")}</h2>
      <p className="muted small" style={{ marginTop: -4 }}>{say("For a variable rate. A swap fixes the rate; a cap limits how high it can go. Leave empty if there is none.", "Pentru dobânda variabilă. Un swap fixează dobânda; un cap limitează cât poate crește. Lasă gol dacă nu există.")}</p>
      <div className="form-grid">
        {field(say("Hedge", "Instrument"), (
          <select name="hedgeKind" defaultValue={loan?.hedgeKind ?? ""}>
            <option value="">{say("Not recorded", "Neînregistrat")}</option>
            <option value="none">{say("None", "Niciunul")}</option>
            <option value="swap">{say("Interest-rate swap", "Swap pe dobândă")}</option>
            <option value="cap">{say("Interest-rate cap", "Cap pe dobândă")}</option>
          </select>
        ))}
        {field(say("Share of the loan hedged %", "Procent acoperit %"), <input type="text" name="hedgedPct" inputMode="decimal" defaultValue={loan?.hedgedPct ?? ""} placeholder="75" />)}
        {field(say("Hedge end date", "Data finală a acoperirii"), <input type="date" name="hedgeEndsOn" defaultValue={loan?.hedgeEndsOn ?? ""} />, say("Usually the same as the loan", "De obicei aceeași cu a creditului"))}
        {field(say("Cap strike %", "Plafonul dobânzii %"), <input type="text" name="capStrikePct" inputMode="decimal" defaultValue={loan?.capStrikePct ?? ""} placeholder="3,50" />, say("For a cap only", "Doar pentru cap"))}
      </div>

      <h2>{say("Repayments", "Rambursare")}</h2>
      <div className="form-grid">
        {field(say("How it is repaid", "Mod de rambursare"), (
          <select name="amortisationType" defaultValue={loan?.amortisation ?? "annuity"}>
            <option value="annuity">{say("Equal payments, or annuity", "Rate egale, adică anuitate")}</option>
            <option value="linear">{say("Equal principal, falling payments", "Principal egal, rate descrescătoare")}</option>
            <option value="bullet">{say("Interest only, all principal at the end", "Doar dobândă, principalul la final")}</option>
            <option value="custom">{say("I will import the bank's schedule", "Import graficul băncii")}</option>
          </select>
        ))}
        {field(say("How often", "Frecvență"), (
          <select name="paymentFrequencyMonths" defaultValue={String(loan?.frequency ?? 1)}>
            <option value="1">{say("Monthly", "Lunar")}</option>
            <option value="3">{say("Quarterly", "Trimestrial")}</option>
            <option value="6">{say("Every 6 months", "Semestrial")}</option>
            <option value="12">{say("Yearly", "Anual")}</option>
          </select>
        ))}
        {field(say("First payment date", "Data primei rate"), <input type="date" name="firstPaymentDate" defaultValue={loan?.firstPaymentDate ?? ""} />, say("Leave empty: one period after signing", "Gol: o perioadă după semnare"))}
      </div>
      <label className="bar" style={{ margin: "2px 0 12px" }}>
        <input type="checkbox" name="buildSchedule" defaultChecked={!loan || loan.schedule.length === 0} />
        <span>{say("Build the repayment schedule from these terms. This replaces the planned payments", "Construiește graficul de rambursare din aceste date. Ratele planificate se înlocuiesc")}</span>
      </label>

      <h2>{say("Security and contract", "Garanții și contract")}</h2>
      {properties.length > 0 && (
        <fieldset className="field" style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
          <span>{say("Buildings used as security", "Clădiri aduse în garanție")}</span>
          <div className="bar">
            {properties.map((p) => (
              <label key={p.id} className="badge" style={{ padding: "4px 10px", cursor: "pointer" }}>
                <input type="checkbox" name="propertyId" value={p.id} defaultChecked={linked.has(p.id)} style={{ marginRight: 6 }} />
                {p.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!loan && field(say("Signed contract (optional)", "Contractul semnat (opțional)"), <input type="file" name="file" accept={ACCEPT} />, say("PDF, Word or a scan, up to 15 MB. You can add more files later.", "PDF, Word sau scanare, până la 15 MB. Poți adăuga și alte fișiere ulterior."))}
      {field(say("Notes", "Note"), <textarea name="notes" rows={2} defaultValue={loan?.notes ?? ""} placeholder={say("Anything worth remembering: fees, early repayment terms…", "Orice merită reținut: comisioane, rambursare anticipată…")} />)}
      <div className="bar">
        <button className="btn primary" type="submit">{say("Save loan", "Salvează creditul")}</button>
        <Link className="btn" href={loan ? `/debt/${loan.id}` : "/debt"}>{say("Cancel", "Renunță")}</Link>
      </div>
    </form>
  );
}
