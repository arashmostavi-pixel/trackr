import { today } from "@trackr/domain";
import { companyWarnings, isValidCui } from "@trackr/domain/efactura";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { gradeLabel, STAGES } from "@/components/risk-view";
import { inOrg, requireCtx } from "@/lib/context";
import { readReminderSettings } from "@trackr/domain/mail";
import { date, money, monthLabel, num } from "@/lib/format";
import { sayer, sectorLabel } from "@/lib/i18n";
import { leaseNumber } from "@/lib/leasing";
import { tenantProfile } from "@/lib/tenants";
import { checkTenantAction } from "../../efactura/actions";
import { addNoteAction, removeContactAction, removeNoteAction, saveContactAction, saveTenantAction, undoPaymentAction } from "../actions";
import { ReminderPanel } from "./reminders";

const UUID = /^[0-9a-f-]{36}$/i;

/** One tenant: contacts, leases, account, messages sent and the full history. */
export default async function TenantPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const p = await tenantProfile(ctx, id);
  if (!p) notFound();
  const L = ctx.locale;
  const remindersOn = (await inOrg(ctx, (tx) => readReminderSettings(tx))).enabled;
  const say = sayer(L);
  const now = today();
  const t = p.tenant;
  const can = ctx.canWrite;
  const active = p.leases.filter((l) => l.status === "active");
  const rent = active.reduce((a, l) => a + (l.rent ?? 0), 0);
  const rentCur = active[0]?.currency ?? ctx.currency;
  const open = p.charges.filter((c) => c.status === "open" && c.gross - c.paid > 0.005);
  const balance = open.reduce((a, c) => a + c.gross - c.paid, 0);
  const overdue = open.filter((c) => c.due < now).reduce((a, c) => a + c.gross - c.paid, 0);
  const cur = open[0]?.currency ?? p.charges[0]?.currency ?? ctx.currency;
  const nextEnd = active.map((l) => l.end_date).sort()[0] ?? null;
  const lastPay = p.payments[0] ?? null;
  const person = t.kind === "natural_person";
  const err = typeof sp.error === "string" ? sp.error : null;
  const EVENT: Record<string, string> = {
    lease_start: say("Lease starts", "Începe contractul"), lease_end: say("Lease ends", "Se încheie contractul"), lease_extended: say("Lease extended", "Contract prelungit"), lease_changed: say("Lease terms changed", "Condiții modificate"),
    payment: say("Payment received", "Plată primită"), message: say("Email sent", "Email trimis"), message_failed: say("Email failed", "Email netrimis"),
    note: say("Note", "Notă"), created: say("Tenant added", "Chiriaș adăugat"), grade: say("Credit grade set to", "Nota de credit setată la"), contact_added: say("Contact added", "Contact adăugat"),
  };
  const CHARGE: Record<string, string> = {
    rent: say("Rent", "Chirie"), service_charge: say("Service charge", "Servicii"), utilities: say("Utilities", "Utilități"), parking: say("Parking", "Parcare"),
    penalty: say("Penalty", "Penalitate"), other: say("Other", "Altele"),
  };
  const Timeline = ({ events }: { events: typeof p.events }) => (
    <ol className="timeline">
      {events.map((e, i) => (
        <li key={`${e.kind}-${e.ref ?? i}-${i}`} className={`tl-${e.kind}`}>
          <span className="tl-date nowrap">{date(e.at, L)}</span>
          <span className="tl-kind">{EVENT[e.kind] ?? e.kind}{e.kind === "grade" ? ` ${gradeLabel(Number(e.text), L)}` : ""}</span>
          <span className="tl-text">{e.kind === "payment" ? <>{money(e.amount ?? 0, e.currency ?? cur, L, { compact: false, digits: 2 })}{e.text ? <span className="muted">, {e.text}</span> : null}</> : e.kind === "grade" ? "" : e.kind === "lease_extended" ? `${e.text.split("|")[0]}, ${say("now to", "acum până la")} ${date(e.text.split("|")[1], L)}` : e.text}</span>
          {can && e.kind === "note" && e.ref && (
            <form action={removeNoteAction} className="tl-x noprint">
              <input type="hidden" name="tenantId" value={t.id} /><input type="hidden" name="noteId" value={e.ref} />
              <ConfirmButton className="link small" label={say("Delete", "Șterge")} message={say("Delete this note?", "Ștergi această notă?")} />
            </form>
          )}
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <div className="crumbs"><Link href="/tenants">{say("Tenants", "Chiriași")}</Link> /</div>
      <div className="page-head">
        <div>
          <h1>{t.name}</h1>
          <p>
            {person ? say("Natural person", "Persoană fizică") : t.sector ? sectorLabel(L, t.sector) : say("Company", "Companie")}
            {t.tax_id ? `, ${say("tax ID", "CUI")} ${t.tax_id}` : ""}
            {t.parent_id && t.parent_name ? <> , {say("part of", "parte din")} <Link className="link" href={`/tenants/${t.parent_id}`}>{t.parent_name}</Link></> : null}
          </p>
        </div>
      </div>
      {sp.saved && <div className="notice ok" role="status">{say("Details saved.", "Detaliile au fost salvate.")}</div>}
      {sp.contact && <div className="notice ok" role="status">{say("Contact saved.", "Contactul a fost salvat.")}</div>}
      {sp.removed && <div className="notice ok" role="status">{say("Contact removed.", "Contactul a fost șters.")}</div>}
      {sp.undone && <div className="notice ok" role="status">{say("Payment removed. The charges it settled are unpaid again.", "Plata a fost ștearsă. Sumele stinse de ea sunt din nou neplătite.")}</div>}
      {sp.unnoted && <div className="notice ok" role="status">{say("Note deleted.", "Nota a fost ștearsă.")}</div>}
      {sp.noted && <div className="notice ok" role="status">{say("Note added to the history.", "Nota a fost adăugată în istoric.")}</div>}
      {sp.sent && <div className="notice ok" role="status">{say("Reminder sent.", "Notificarea a fost trimisă.")}</div>}
      {err && <div className="notice err" role="alert">{err}</div>}
      {sp.anaf && <div className="notice ok" role="status">{say("Checked in ANAF's register.", "Verificat în registrul ANAF.")}</div>}
      {typeof sp.anafError === "string" && <div className="notice err" role="alert">{sp.anafError}</div>}
      {(() => {
        const f = t.anaf_profile;
        return f ? companyWarnings(f).map((w) => <div key={w.en} className={`notice ${w.level === "bad" ? "err" : ""}`} role="alert">{say("ANAF register", "Registrul ANAF")}: {w[L]}</div>) : null;
      })()}

      <nav className="tabs" aria-label={say("Sections", "Secțiuni")}>
        <a href="#contacts">{say("Contacts", "Contacte")}</a>
        <a href="#leases">{say("Leases", "Contracte")}</a>
        <a href="#account">{say("Account", "Cont")}</a>
        <a href="#messages">{say("Reminders", "Notificări")}</a>
        <a href="#history">{say("History", "Istoric")}</a>
        <a href="#details">{say("Details", "Detalii")}</a>
      </nav>

      <div className="kpis c3" style={{ marginBottom: 18 }}>
        <div className="kpi"><span className="lab">{say("Rent a month", "Chirie pe lună")}</span><span className="val">{rent ? money(rent, rentCur, L, { compact: false }) : "–"}</span><span className="sub">{say(`${active.length} active lease${active.length === 1 ? "" : "s"}`, active.length === 1 ? "1 contract activ" : `${active.length} contracte active`)}</span></div>
        <div className="kpi"><span className="lab">{say("Balance", "Sold")}</span><span className="val">{money(balance, cur, L, { compact: false })}</span><span className="sub">{overdue > 0.005 ? <span className="neg">{say(`${money(overdue, cur, L, { compact: false })} overdue`, `${money(overdue, cur, L, { compact: false })} restant`)}</span> : say("nothing overdue", "nimic restant")}</span></div>
        <div className="kpi"><span className="lab">{say("Last payment", "Ultima plată")}</span><span className="val">{lastPay ? date(lastPay.received_on, L) : "–"}</span><span className="sub">{lastPay ? money(lastPay.amount, lastPay.currency, L, { compact: false }) : say("none recorded", "nicio plată")}</span></div>
        <div className="kpi"><span className="lab">{say("Next lease end", "Următoarea expirare")}</span><span className="val">{nextEnd ? date(nextEnd, L) : "–"}</span><span className="sub" /></div>
        <div className="kpi"><span className="lab">{say("Credit grade", "Notă de credit")}</span><span className="val">{person ? "–" : gradeLabel(t.credit_grade, L)}</span><span className="sub">{t.credit_grade_on ? `${date(t.credit_grade_on, L)}${t.credit_source ? `, ${t.credit_source}` : ""}` : ""}</span></div>
        <div className="kpi"><span className="lab">{say("Reminders", "Notificări")}</span><span className="val">{!t.reminders ? say("Off", "Oprite") : remindersOn ? say("On", "Pornite") : say("Not sent", "Netrimise")}</span><span className="sub">{t.reminders && !remindersOn ? say("switched off for the organization", "oprite pentru organizație") : t.language === "en" ? "English" : "Română"}{t.reminders && remindersOn ? <>, <a className="link" href="#messages">{say("see schedule", "vezi programul")}</a></> : null}</span></div>
      </div>

      <section id="contacts" className="risk-section">
        <h2>{say("Contacts", "Contacte")}</h2>
        <div className="card">
          {p.contacts.length === 0 && <p className="muted" style={{ marginTop: 0 }}>{say("No contact yet. Add one to send rent reminders.", "Niciun contact. Adaugă unul ca să trimiți notificări de plată.")}</p>}
          {p.contacts.length > 0 && (
            <table className="tbl">
              <thead><tr><th>{say("Name", "Nume")}</th><th>{say("Role", "Rol")}</th><th>{say("Email", "Email")}</th><th>{say("Phone", "Telefon")}</th><th>{say("Reminders", "Notificări")}</th>{can && <th />}</tr></thead>
              <tbody>
                {p.contacts.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.name}</b>{c.is_primary && <span className="badge" style={{ marginLeft: 6 }}>{say("Main", "Principal")}</span>}</td>
                    <td>{c.role ?? "–"}</td>
                    <td>{c.email ? <a className="link" href={`mailto:${c.email}`}>{c.email}</a> : "–"}</td>
                    <td>{c.phone ? <a className="link" href={`tel:${c.phone.replace(/\s/g, "")}`}>{c.phone}</a> : "–"}</td>
                    <td>{c.email && c.receives_reminders ? say("Yes", "Da") : say("No", "Nu")}</td>
                    {can && (
                      <td className="nowrap">
                        <details className="more inline">
                          <summary>{say("Edit", "Modifică")}</summary>
                          <ContactForm tenantId={t.id} c={c} locale={L} />
                          <form action={removeContactAction} style={{ marginTop: 8 }}>
                            <input type="hidden" name="tenantId" value={t.id} />
                            <input type="hidden" name="contactId" value={c.id} />
                            <button className="btn sm" type="submit">{say("Remove contact", "Șterge contactul")}</button>
                          </form>
                        </details>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {can && (
            <details className="more" open={p.contacts.length === 0}>
              <summary>{say("Add a contact", "Adaugă un contact")}</summary>
              <ContactForm tenantId={t.id} locale={L} />
            </details>
          )}
        </div>
      </section>

      <section id="leases" className="risk-section">
        <h2>{say("Leases", "Contracte")}</h2>
        <div className="card scroll">
          {p.leases.length === 0 ? <p className="muted" style={{ margin: 0 }}>{say("No lease recorded.", "Niciun contract înregistrat.")}</p> : (
            <table className="tbl">
              <thead><tr>
                <th>{say("Space", "Spațiu")}</th><th>{say("Reference", "Referință")}</th><th>{say("Status", "Stare")}</th><th>{say("Starts", "Început")}</th><th>{say("Ends", "Sfârșit")}</th>
                <th className="num">{say("Rent a month", "Chirie pe lună")}</th><th className="num">{say("Security", "Garanții")}</th><th>{say("Renewal", "Reînnoire")}</th>
              </tr></thead>
              <tbody>
                {p.leases.map((l) => (
                  <tr key={l.id}>
                    <td>{l.units.length ? l.units.map((u, i) => (
                      <div key={u.id}>{i === 0 || u.property_id !== l.units[i - 1]!.property_id ? <Link className="link" href={`/properties/${u.property_id}`}>{u.property}</Link> : null} <Link className="link" href={`/properties/${u.property_id}?unit=${u.id}#plan`}>{u.code}</Link> <span className="muted small">{num(u.area, L, 0)} {say("sqm", "mp")}</span></div>
                    )) : "–"}</td>
                    <td><Link className="link" href={`/leases/${l.id}`}>{leaseNumber(l.reference) ?? say("Open lease", "Deschide contractul")}</Link>{l.versions > 1 && <div className="muted small">{say(`${l.versions - 1} amendment${l.versions > 2 ? "s" : ""}`, l.versions === 2 ? "1 act adițional" : `${l.versions - 1} acte adiționale`)}</div>}</td>
                    <td><span className={`badge ${l.status === "active" ? "let" : ""}`}>{l.status === "active" ? say("Active", "Activ") : l.status === "draft" ? say("Draft", "Ciornă") : say("Ended", "Încheiat")}</span></td>
                    <td className="nowrap">{date(l.start_date, L)}</td>
                    <td className="nowrap">{date(l.end_date, L)}</td>
                    <td className="num">{l.rent != null ? money(l.rent, l.currency, L, { compact: false }) : "–"}</td>
                    <td className="num">{l.security ? money(l.security, l.security_currency ?? l.currency, L, { compact: false }) : "–"}</td>
                    <td>{l.status === "active" && l.type === "commercial" ? (STAGES.find((s) => s.key === (l.stage ?? "none"))?.[L]) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section id="account" className="risk-section">
        <h2>{say("Account", "Cont")}</h2>
        <div className="grid g2">
          <div className="card scroll">
            <h3 className="sub-h">{say("Charges, last 24 months", "Sume datorate, ultimele 24 de luni")}</h3>
            {p.charges.length === 0 ? <p className="muted">{say("No charges.", "Nicio sumă.")}</p> : (
              <table className="tbl">
                <thead><tr><th>{say("Period", "Perioadă")}</th><th>{say("Type", "Tip")}</th><th>{say("Due", "Scadență")}</th><th className="num">{say("Amount", "Sumă")}</th><th className="num">{say("Unpaid", "Neplătit")}</th></tr></thead>
                <tbody>
                  {p.charges.slice(0, 12).map((c) => {
                    const left = c.status === "open" ? c.gross - c.paid : 0;
                    return (
                      <tr key={c.id}>
                        <td className="nowrap">{monthLabel(c.period, L)}</td>
                        <td>{CHARGE[c.type] ?? c.type}{c.status === "cancelled" && <span className="muted small"> {say("cancelled", "anulată")}</span>}</td>
                        <td className="nowrap">{date(c.due, L)}</td>
                        <td className="num">{money(c.gross, c.currency, L, { compact: false, digits: 2 })}</td>
                        <td className="num">{left > 0.005 ? <span className={c.due < now ? "neg" : ""}>{money(left, c.currency, L, { compact: false, digits: 2 })}</span> : "–"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {p.charges.length > 12 && <p className="muted small">{say(`Latest 12 of ${p.charges.length}. The rest are under All records.`, `Ultimele 12 din ${p.charges.length}. Restul sunt în Toate înregistrările.`)}</p>}
            {can && overdue > 0.005 && <p className="small"><Link className="link" href={`/collections?tenant=${t.id}`}>{say("Record payments in Collections", "Înregistrează plăți în Încasări")}</Link></p>}
          </div>
          <div className="card scroll">
            <h3 className="sub-h">{say("Payments", "Plăți")}</h3>
            {p.payments.length === 0 ? <p className="muted">{say("No payments recorded.", "Nicio plată înregistrată.")}</p> : (
              <table className="tbl">
                <thead><tr><th>{say("Received", "Primită")}</th><th className="num">{say("Amount", "Sumă")}</th><th>{say("Reference", "Referință")}</th>{can && <th />}</tr></thead>
                <tbody>
                  {p.payments.slice(0, 12).map((x) => (
                    <tr key={x.id}><td className="nowrap">{date(x.received_on, L)}</td><td className="num">{money(x.amount, x.currency, L, { compact: false, digits: 2 })}</td><td className="small">{x.reference ?? "–"}</td>{can && <td className="num">{x.by_hand && (
                      <form action={undoPaymentAction}><input type="hidden" name="tenantId" value={t.id} /><input type="hidden" name="paymentId" value={x.id} />
                        <ConfirmButton className="link small" label={say("Undo", "Anulează")} message={say("Remove this payment? The charges it settled become unpaid again.", "Ștergi această plată? Sumele pe care le-a stins devin din nou neplătite.")} />
                      </form>)}</td>}</tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      <section id="messages" className="risk-section">
        <h2>{say("Reminders", "Notificări")}</h2>
        <ReminderPanel ctx={ctx} profile={p} overdue={overdue} balance={balance} currency={cur} />
      </section>

      <section id="history" className="risk-section">
        <h2>{say("History", "Istoric")}</h2>
        <div className="card">
          {can && (
            <form action={addNoteAction} className="form-grid" style={{ marginBottom: 12 }}>
              <input type="hidden" name="tenantId" value={t.id} />
              <label className="field" style={{ gridColumn: "1 / -2" }}><span>{say("Add a note: a call, a visit, an agreement", "Adaugă o notă: un apel, o vizită, o înțelegere")}</span><input type="text" name="body" maxLength={4000} required /></label>
              <label className="field"><span>{say("Date", "Data")}</span><input type="date" name="notedOn" defaultValue={now} /></label>
              <div className="bar"><button className="btn" type="submit">{say("Add note", "Adaugă nota")}</button></div>
            </form>
          )}
          {p.events.length === 0 ? <p className="muted" style={{ margin: 0 }}>{say("Nothing recorded yet.", "Nimic înregistrat încă.")}</p> : (
            <Timeline events={p.events.slice(0, 20)} />
          )}
          {p.events.length > 20 && (
            <details className="more">
              <summary>{say(`Older entries (${p.events.length - 20})`, `Intrări mai vechi (${p.events.length - 20})`)}</summary>
              <Timeline events={p.events.slice(20)} />
            </details>
          )}
        </div>
      </section>
      {!person && (
        <section id="anaf" className="risk-section anaf-card">
          <h2>{say("ANAF register", "Registrul ANAF")}</h2>
          {t.anaf_profile ? (
            <ul className="ef-facts">
              <li><b>{t.anaf_profile.name}</b>{t.anaf_profile.regCom ? ` · ${t.anaf_profile.regCom}` : ""}{t.anaf_profile.caen ? ` · CAEN ${t.anaf_profile.caen}` : ""}</li>
              <li>{t.anaf_profile.address ?? "–"}</li>
              <li>
                {t.anaf_profile.vatPayer ? say("VAT payer", "Plătitor de TVA") : say("Not a VAT payer", "Neplătitor de TVA")}
                {t.anaf_profile.vatOnCollection ? ` · ${say("VAT on collection", "TVA la încasare")}` : ""}
                {` · ${t.anaf_profile.eFactura ? say("in the RO e-Factura register", "în Registrul RO e-Factura") : say("not in the RO e-Factura register", "nu este în Registrul RO e-Factura")}`}
                {t.anaf_profile.inactive ? <span className="neg"> · {say("inactive", "inactiv")}</span> : ""}
              </li>
              <li className="muted small">{t.anaf_profile.status}{t.anaf_checked_on ? ` · ${say("checked on", "verificat la")} ${date(t.anaf_checked_on, L)}` : ""}</li>
            </ul>
          ) : (
            <p className="muted">{say("Not checked yet. ANAF's public register gives the official name and address, VAT status and whether the company is inactive. Invoices to this tenant use that address.", "Neverificat încă. Registrul public ANAF dă denumirea și adresa oficiale, statutul de TVA și dacă firma este inactivă. Facturile către acest chiriaș folosesc acea adresă.")}</p>
          )}
          {isValidCui(t.tax_id) ? (
            <form action={checkTenantAction}><input type="hidden" name="id" value={t.id} /><button className="btn" type="submit">{t.anaf_profile ? say("Check again", "Verifică din nou") : say("Check at ANAF", "Verifică la ANAF")}</button></form>
          ) : (
            <p className="muted small">{say("Add a valid CUI under Details to check it.", "Adăugați un CUI valid la Detalii pentru verificare.")}</p>
          )}
        </section>
      )}

      <section id="details" className="risk-section">
        <h2>{say("Details", "Detalii")}</h2>
        <div className="card">
          <form action={saveTenantAction}>
            <fieldset disabled={!can} style={{ border: 0, padding: 0, margin: 0 }}>
              <input type="hidden" name="tenantId" value={t.id} />
              <div className="form-grid">
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>{say("Address for notices", "Adresa pentru notificări")}</span><input type="text" name="address" defaultValue={t.address ?? ""} maxLength={500} /></label>
                <label className="field"><span>{say("Language for messages", "Limba mesajelor")}</span>
                  <select name="language" defaultValue={t.language}><option value="ro">Română</option><option value="en">English</option></select>
                </label>
                <label className="field check"><input type="checkbox" name="reminders" defaultChecked={t.reminders} /> <span>{say("Send rent reminders to this tenant", "Trimite notificări de plată acestui chiriaș")}</span></label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>{say("Notes", "Note")}</span><textarea name="notes" rows={3} defaultValue={t.notes ?? ""} maxLength={4000} /></label>
              </div>
              {can && <div className="bar"><button className="btn primary" type="submit">{say("Save details", "Salvează detaliile")}</button></div>}
            </fieldset>
          </form>
          <p className="muted small">{say(
            "Name, tax ID, sector and credit grade come from the rent roll import and the Risks tab. Personal ID numbers are never stored.",
            "Numele, CUI-ul, domeniul și nota de credit vin din importul situației chiriilor și din tabul Riscuri. CNP-urile nu se stochează niciodată.",
          )}</p>
        </div>
      </section>
    </>
  );
}

function ContactForm({ tenantId, c, locale }: { tenantId: string; c?: { id: string; name: string; email: string | null; phone: string | null; role: string | null; is_primary: boolean; receives_reminders: boolean }; locale: "en" | "ro" }) {
  const say = sayer(locale);
  return (
    <form action={saveContactAction} className="form-grid" style={{ marginTop: 10 }}>
      <input type="hidden" name="tenantId" value={tenantId} />
      {c && <input type="hidden" name="contactId" value={c.id} />}
      <label className="field"><span>{say("Name", "Nume")}</span><input type="text" name="name" defaultValue={c?.name ?? ""} required maxLength={200} /></label>
      <label className="field"><span>{say("Role", "Rol")}</span><input type="text" name="role" defaultValue={c?.role ?? ""} placeholder={say("Accounts, director, facility", "Contabilitate, director, administrare")} maxLength={120} /></label>
      <label className="field"><span>{say("Email", "Email")}</span><input type="email" name="email" defaultValue={c?.email ?? ""} maxLength={254} /></label>
      <label className="field"><span>{say("Phone", "Telefon")}</span><input type="text" name="phone" defaultValue={c?.phone ?? ""} maxLength={40} inputMode="tel" /></label>
      <label className="field check"><input type="checkbox" name="isPrimary" defaultChecked={c?.is_primary ?? false} /> <span>{say("Main contact", "Contact principal")}</span></label>
      <label className="field check"><input type="checkbox" name="receivesReminders" defaultChecked={c?.receives_reminders ?? true} /> <span>{say("Gets rent reminders", "Primește notificări de plată")}</span></label>
      <div className="bar"><button className="btn primary" type="submit">{c ? say("Save contact", "Salvează contactul") : say("Add contact", "Adaugă contactul")}</button></div>
    </form>
  );
}
