import { COUNTIES, companyWarnings } from "@trackr/domain/efactura";
import { requireCtx } from "@/lib/context";
import { EfacturaHead, EfacturaNotices } from "@/components/efactura-head";
import { efacturaState, entityFacts } from "@/lib/efactura";
import { date } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { finishConnectAction, checkEntityAction, disconnectAction, saveEntityAction, saveSettingsAction } from "../actions";

const DAY = 86_400_000;

/**
 * Everything e-Factura needs, in the order an owner does it: the companies' invoice details,
 * the SPV connection with the qualified certificate, and the switch from ANAF's test
 * environment to production.
 */
export default async function SetupPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const L = ctx.locale;
  const say = sayer(L);
  const sp = await searchParams;
  const st = await efacturaState(ctx);
  const c = st.connection;
  const connected = !!c?.hasTokens && c.status !== "paused";
  const can = ctx.canAdmin;
  const daysLeft = (iso: string | null) => (iso ? Math.floor((Date.parse(iso) - Date.now()) / DAY) : null);
  const refreshLeft = daysLeft(c?.refreshExpiresAt ?? null);

  return (
    <>
      <EfacturaHead
        tab="setup" locale={L} title={say("e-Factura setup", "Configurare e-Factura")} environment={st.settings.environment} connected={connected}
        counts={{ invoices: st.issued.issued + st.issued.rejected, received: st.received.new }}
        lede={say(
          "Three steps: the details printed on each company's invoices, one connection to SPV with the qualified certificate of a person with SPV rights for the companies, then the switch to production.",
          "Trei pași: datele tipărite pe facturile fiecărei companii, o conexiune la SPV cu certificatul calificat al unei persoane cu drepturi SPV pentru companii, apoi trecerea în producție.",
        )}
      />
      <EfacturaNotices sp={sp} locale={L} />

      <h2 id="companies">{say("1. Companies that issue invoices", "1. Companiile care emit facturi")}</h2>
      {st.entities.length === 0 && <div className="notice">{say("No company yet. Companies come with the rent roll import or can be added under Data.", "Nicio companie încă. Companiile vin din importul situației chiriilor sau se adaugă din Date.")}</div>}
      <div className="groups">
        {st.entities.map((e) => {
          const f = entityFacts(e);
          const warn = f ? companyWarnings(f) : [];
          return (
            <section key={e.id} className="card ef-entity">
              <header className="ef-entity-h">
                <div>
                  <h3>{e.name}</h3>
                  <div className="muted small">
                    {e.gaps.length === 0 ? <span className="pos">{say("Ready to invoice", "Gata de facturare")}</span> : say(`Missing: ${e.gaps.map((g) => g.en).join(", ")}`, `Lipsește: ${e.gaps.map((g) => g.ro).join(", ")}`)}
                    {e.anafCheckedOn && <> · {say("Checked at ANAF on", "Verificată la ANAF la")} {date(e.anafCheckedOn, L)}{f ? ` · ${f.vatPayer ? say("VAT payer", "plătitor de TVA") : say("not a VAT payer", "neplătitor de TVA")}${f.eFactura ? ` · ${say("in the RO e-Factura register", "în Registrul RO e-Factura")}` : ""}` : ""}</>}
                  </div>
                  {warn.map((w) => <div key={w.en} className="neg small">{w[L]}</div>)}
                </div>
                {can && e.cui && (
                  <form action={checkEntityAction}><input type="hidden" name="id" value={e.id} /><button className="btn" type="submit">{say("Fill in from ANAF", "Completează din ANAF")}</button></form>
                )}
              </header>
              <form action={saveEntityAction}>
                <input type="hidden" name="id" value={e.id} />
                <fieldset disabled={!can} className="plain">
                  <div className="form-grid">
                    <label className="field"><span>CUI</span><input name="taxId" defaultValue={e.taxId ?? ""} placeholder="RO12345674" maxLength={14} /></label>
                    <label className="field"><span>{say("Trade register no.", "Nr. Registrul Comerțului")}</span><input name="regCom" defaultValue={e.regCom ?? ""} placeholder="J40/1234/2019" maxLength={60} /></label>
                    <label className="field check"><input type="checkbox" name="vatRegistered" defaultChecked={e.vatRegistered} /> <span>{say("Registered for VAT", "Înregistrată în scopuri de TVA")}</span></label>
                    <label className="field wide"><span>{say("Street and number", "Strada și numărul")}</span><input name="street" defaultValue={e.street ?? ""} maxLength={150} /></label>
                    <label className="field"><span>{say("City, or Sector 1-6 in Bucharest", "Localitatea, sau Sector 1-6 în București")}</span><input name="city" defaultValue={e.city ?? ""} maxLength={50} /></label>
                    <label className="field"><span>{say("County", "Județ")}</span>
                      <select name="county" defaultValue={e.county ?? ""}>
                        <option value="">–</option>
                        {COUNTIES.map((x) => <option key={x.code} value={x.code}>{x.names[x.names.length > 1 ? 1 : 0]} ({x.code})</option>)}
                      </select>
                    </label>
                    <label className="field"><span>{say("Postal code", "Cod poștal")}</span><input name="postalCode" defaultValue={e.postalCode ?? ""} maxLength={20} /></label>
                    <label className="field"><span>IBAN</span><input name="iban" defaultValue={e.iban ?? ""} maxLength={34} /></label>
                    <label className="field"><span>{say("Bank", "Banca")}</span><input name="bankName" defaultValue={e.bankName ?? ""} maxLength={100} /></label>
                    <label className="field"><span>{say("Invoice series", "Seria facturilor")}</span><input name="invoiceSeries" defaultValue={e.invoiceSeries ?? ""} placeholder="CO" maxLength={10} /></label>
                    <label className="field"><span>{say("Next number", "Următorul număr")}</span><input type="number" name="invoiceNext" min={e.invoiceNext} defaultValue={e.invoiceNext} /></label>
                    <label className="field"><span>{say("Days to pay, if the lease says nothing", "Zile de plată, dacă contractul nu prevede")}</span><input type="number" name="invoiceDueDays" min={0} max={120} defaultValue={e.invoiceDueDays} /></label>
                    <label className="field"><span>Email</span><input type="email" name="email" defaultValue={e.email ?? ""} maxLength={254} /></label>
                    <label className="field"><span>{say("Phone", "Telefon")}</span><input name="phone" defaultValue={e.phone ?? ""} maxLength={40} /></label>
                  </div>
                  {can && <div className="bar"><button className="btn primary" type="submit">{say("Save", "Salvează")}</button></div>}
                </fieldset>
              </form>
              <p className="muted small">{say(
                "The next number can only go up: an invoice number is never used twice. If the company already issued invoices elsewhere this year, start after the last one.",
                "Următorul număr poate doar să crească: un număr de factură nu se folosește de două ori. Dacă firma a emis deja facturi în alt program anul acesta, continuați după ultimul.",
              )}</p>
            </section>
          );
        })}
      </div>

      <h2 id="connect">{say("2. Connection to SPV", "2. Conexiunea la SPV")}</h2>
      <div className="grid g2">
        <section className="card">
          {connected ? (
            <>
              <p><span className="badge good">{say("Connected", "Conectat")}</span> {c?.connectedBy && say(`by ${c.connectedBy}`, `de ${c.connectedBy}`)} {c?.connectedAt && say(`on ${date(c.connectedAt.slice(0, 10), L)}`, `la ${date(c.connectedAt.slice(0, 10), L)}`)}</p>
              <ul className="ef-facts">
                <li>{say("Access renews by itself until", "Accesul se reînnoiește automat până la")} <b>{date(c?.refreshExpiresAt?.slice(0, 10) ?? null, L)}</b>{refreshLeft != null && refreshLeft < 30 && <span className="neg"> · {say(`${refreshLeft} days left: connect again with the certificate`, `${refreshLeft} zile rămase: conectați-vă din nou cu certificatul`)}</span>}</li>
                {c?.lastSyncAt && <li>{say("Last check with ANAF", "Ultima verificare la ANAF")}: {new Date(c.lastSyncAt).toLocaleString(L === "ro" ? "ro-RO" : "en-GB", { timeZone: "Europe/Bucharest" })}</li>}
                {c?.lastError && <li className="neg">{c.lastError}</li>}
              </ul>
              {can && (
                <div className="bar">
                  <a className="btn" href="/api/anaf/connect">{say("Connect again", "Reconectare")}</a>
                  <form action={disconnectAction}><button className="btn" type="submit">{say("Disconnect", "Deconectare")}</button></form>
                </div>
              )}
            </>
          ) : st.env.configured ? (
            <>
              <p>{say(
                "Plug in the qualified certificate (USB token) of a person with SPV rights for the companies, then connect. ANAF asks the browser for the certificate and sends you back here.",
                "Introduceți certificatul calificat (token USB) al unei persoane cu drepturi SPV pentru companii, apoi conectați-vă. ANAF cere certificatul în browser și vă trimite înapoi aici.",
              )}</p>
              {can ? (
                <>
                  <a className="btn primary" href="/api/anaf/connect">{say("Connect to SPV", "Conectează la SPV")}</a>
                  {st.env.redirectUri.startsWith("https://localhost") && (
                    <>
                      <p className="muted small">{say("After the certificate, the browser may warn about the address localhost. It is this computer: choose Advanced, then continue.", "După certificat, browserul poate avertiza despre adresa localhost. Este acest calculator: alege Avansat, apoi continuă.")}</p>
                      <details className="more">
                        <summary>{say("Stuck after the certificate?", "Te-ai blocat după certificat?")}</summary>
                        <form action={finishConnectAction} className="bar">
                          <input type="text" name="address" required placeholder="https://localhost:3443/api/anaf/callback?code=…" aria-label={say("Address of the page that did not open", "Adresa paginii care nu s-a deschis")} style={{ flex: 1, minWidth: 220 }} autoComplete="off" />
                          <button className="btn" type="submit">{say("Finish", "Finalizează")}</button>
                        </form>
                        <p className="muted small">{say("Copy the whole address of the page that did not open and paste it here within a minute or so: the code in it expires.", "Copiază toată adresa paginii care nu s-a deschis și lipește-o aici în cel mult un minut: codul din ea expiră.")}</p>
                      </details>
                    </>
                  )}
                </>
              ) : <p className="muted">{say("Only an owner or asset manager can connect.", "Doar un proprietar sau administrator de active se poate conecta.")}</p>}
              {c?.lastError && <p className="neg small">{c.lastError}</p>}
            </>
          ) : (
            <>
              <p><span className="badge">{say("Waiting for the ANAF application", "În așteptarea aplicației ANAF")}</span></p>
              <p>{say(
                "Nerva talks to SPV as an OAuth application registered once with ANAF. Its Client ID and Client Secret go in the server's .env; after a restart, the button to connect appears here.",
                "Nerva comunică cu SPV ca aplicație OAuth înregistrată o singură dată la ANAF. Client ID și Client Secret se pun în fișierul .env al serverului; după repornire, aici apare butonul de conectare.",
              )}</p>
            </>
          )}
        </section>
        <section className="card">
          <h3 className="sub-h">{say("Registering Nerva with ANAF (once)", "Înregistrarea Nerva la ANAF (o singură dată)")}</h3>
          <ol className="ef-guide">
            <li>{say("Sign in at anaf.ro with the qualified certificate, then Servicii online › Înregistrare utilizatori › Editare profil Oauth.", "Autentificați-vă pe anaf.ro cu certificatul calificat, apoi Servicii online › Înregistrare utilizatori › Editare profil Oauth.")}</li>
            <li>{say("Add an application named Nerva and tick the E-Factura service.", "Adăugați o aplicație numită Nerva și bifați serviciul E-Factura.")}</li>
            <li>{say("As callback URL enter exactly:", "Ca adresă de callback introduceți exact:")} <code className="ef-code">{st.env.redirectUri}</code></li>
            <li>{say("Generate the Client ID and copy the Client ID and Client Secret into .env:", "Generați Client ID și copiați Client ID și Client Secret în .env:")} <code className="ef-code">ANAF_CLIENT_ID=…{"\n"}ANAF_CLIENT_SECRET=…</code></li>
            <li>{say("Restart Nerva, then press Connect to SPV.", "Reporniți Nerva, apoi apăsați Conectează la SPV.")}</li>
          </ol>
          <p className="muted small">{say(
            "The callback must be reachable by your browser and match the registered one character for character. Tokens are encrypted (AES-256-GCM) before they are stored, never shown, and kept out of the audit log. Access lasts 90 days and renews by itself for a year; then the certificate is needed again.",
            "Adresa de callback trebuie să fie accesibilă din browser și identică, caracter cu caracter, cu cea înregistrată. Tokenurile sunt criptate (AES-256-GCM) înainte de salvare, nu se afișează și nu intră în jurnalul de audit. Accesul durează 90 de zile și se reînnoiește automat timp de un an; apoi e nevoie din nou de certificat.",
          )}</p>
        </section>
      </div>

      <h2 id="settings">{say("3. How Nerva works with SPV", "3. Cum lucrează Nerva cu SPV")}</h2>
      <section className="card">
        <form action={saveSettingsAction}>
          <fieldset disabled={!can} className="plain">
            <div className="ef-env" role="radiogroup" aria-label={say("Environment", "Mediu")}>
              <label className={`ef-env-opt ${st.settings.environment === "test" ? "on" : ""}`}>
                <input type="radio" name="environment" value="test" defaultChecked={st.settings.environment === "test"} />
                <b>{say("ANAF test environment", "Mediul de test ANAF")}</b>
                <span className="muted small">{say("Invoices are validated by ANAF but have no legal effect. Use it for the first invoices.", "Facturile sunt validate de ANAF, dar nu au efect legal. Folosiți-l pentru primele facturi.")}</span>
              </label>
              <label className={`ef-env-opt ${st.settings.environment === "prod" ? "on" : ""}`}>
                <input type="radio" name="environment" value="prod" defaultChecked={st.settings.environment === "prod"} />
                <b>{say("Production", "Producție")}</b>
                <span className="muted small">{say("Invoices are legally issued and reach the buyer's SPV. Supplier invoices are fetched from here.", "Facturile sunt emise legal și ajung în SPV-ul cumpărătorului. Facturile furnizorilor se preiau de aici.")}</span>
              </label>
            </div>
            <label className="field check"><input type="checkbox" name="autoSync" defaultChecked={st.settings.autoSync} /> <span>{say("Check statuses and fetch supplier invoices every hour (07:00-22:00)", "Verifică stările și preia facturile furnizorilor în fiecare oră (07:00-22:00)")}</span></label>
            <label className="field check"><input type="checkbox" name="sendOnIssue" defaultChecked={st.settings.sendOnIssue} /> <span>{say("Send issued invoices to ANAF automatically at the next check", "Trimite automat facturile emise la ANAF la următoarea verificare")}</span></label>
            {can && <div className="bar"><button className="btn primary" type="submit">{say("Save", "Salvează")}</button></div>}
          </fieldset>
        </form>
      </section>
    </>
  );
}
