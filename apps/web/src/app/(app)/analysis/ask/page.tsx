import { AnalysisHead } from "@/components/analysis-head";
import { AskChat } from "@/components/ask-chat";
import { aiConfigured, aiModel, aiSettings } from "@/lib/ai";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { date } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { today } from "@trackr/domain";
import { saveAiAction } from "./actions";

/** Questions in plain words, answered by Claude from the figures Trackr calculates. */
export default async function AskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const s = await aiSettings(ctx);
  const ds = await getDataset(ctx.orgId, ctx.userId, today());
  const configured = aiConfigured();
  const examples = L === "ro"
    ? ["Care contracte expiră în următoarele 12 luni și câtă chirie reprezintă?", "Ce se întâmplă cu covenantele într-o recesiune severă?", "Unde e cel mai mare risc de lichiditate?", "Ce proprietate a adus cel mai mult randament anul trecut?", "Ce chiriași au restanțe?"]
    : ["Which leases end in the next 12 months, and how much rent is that?", "What happens to the covenants in a severe downturn?", "Where is the biggest liquidity risk?", "Which property returned the most last year?", "Which tenants are behind on rent?"];
  return (
    <>
      <AnalysisHead tab="ask" locale={L} title={say("Ask Trackr", "Întreabă Trackr")} properties={ds.properties} propertyId={null}
        lede={say(
          "Ask about the portfolio in plain words. Claude, Anthropic's AI, reads only figures Trackr has already calculated with its fixed rules: every number in an answer comes from Trackr, not from the AI. It cannot change anything.",
          "Întreabă despre portofoliu în cuvinte simple. Claude, AI-ul Anthropic, citește doar cifre deja calculate de Trackr cu regulile sale fixe: fiecare număr dintr-un răspuns vine din Trackr, nu din AI. Nu poate schimba nimic.",
        )} />
      {sp.saved && <div className="notice ok" role="status">{say("Saved.", "Salvat.")}</div>}
      {!configured && (
        <div className="notice" role="note">{say(
          "AI is not set up on this server. To use it, add ANTHROPIC_API_KEY (from console.anthropic.com) to .env and restart. Optional: AI_MODEL to choose the model.",
          "AI-ul nu este configurat pe acest server. Pentru a-l folosi, adaugă ANTHROPIC_API_KEY (din console.anthropic.com) în .env și repornește. Opțional: AI_MODEL pentru a alege modelul.",
        )}</div>
      )}
      <div className="grid g23">
        <section className="card">
          {configured && s.enabled ? (
            <AskChat examples={examples} labels={{
              placeholder: say("Ask a question about your portfolio", "Pune o întrebare despre portofoliu"), send: say("Ask", "Întreabă"), thinking: say("Working it out from Trackr's figures…", "Calculez din cifrele Trackr…"),
              clear: say("New conversation", "Conversație nouă"), used: say("Figures used:", "Cifre folosite:"),
              errors: {
                off: say("Ask Trackr is switched off for this organization.", "Întreabă Trackr este oprit pentru această organizație."),
                not_configured: say("AI is not set up on this server.", "AI-ul nu este configurat pe acest server."),
                rate: say("Too many questions in the last hour. Try again later.", "Prea multe întrebări în ultima oră. Încearcă mai târziu."),
                failed: say("The AI service did not answer. Try again in a moment.", "Serviciul AI nu a răspuns. Încearcă din nou peste puțin timp."),
                bad_request: say("Write a question first.", "Scrie întâi o întrebare."),
              },
            }} />
          ) : (
            <p className="muted" style={{ margin: 0 }}>{!configured ? say("Ask Trackr needs an API key on the server first.", "Întreabă Trackr are nevoie mai întâi de o cheie API pe server.") : say("Ask Trackr is off for this organization. An owner or asset manager can switch it on here.", "Întreabă Trackr este oprit pentru această organizație. Un proprietar sau administrator de active îl poate porni aici.")}</p>
          )}
        </section>
        <section className="card">
          <h2 className="sub-h">{say("What is sent, and to whom", "Ce se trimite și cui")}</h2>
          <ul className="small" style={{ paddingLeft: 18, marginTop: 0 }}>
            <li>{say("Your question and the figures the answer needs (rounded totals, property names, loan names) go to Anthropic's API to write the answer.", "Întrebarea și cifrele necesare răspunsului (totaluri rotunjite, nume de proprietăți și credite) merg la API-ul Anthropic pentru a scrie răspunsul.")}</li>
            <li>{say("With tenant names hidden, tenants appear as Tenant 1, Tenant 2; contact details are never sent.", "Cu numele chiriașilor ascunse, chiriașii apar ca Chiriaș 1, Chiriaș 2; datele de contact nu se trimit niciodată.")}</li>
            <li>{say("The conversation is not stored by Trackr; each question is written to the audit log without its text.", "Conversația nu este stocată de Trackr; fiecare întrebare apare în jurnalul de audit, fără text.")}</li>
            <li>{say("Anthropic's commercial terms say API data is not used to train models. Check your data-processing agreement before switching it on.", "Termenii comerciali Anthropic spun că datele API nu sunt folosite la antrenarea modelelor. Verifică acordul de prelucrare a datelor înainte de pornire.")}</li>
          </ul>
          <form action={saveAiAction}>
            <fieldset disabled={!ctx.canAdmin} style={{ border: 0, padding: 0, margin: 0 }}>
              <label className="field check"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> <span><b>{say("Ask Trackr is on for this organization", "Întreabă Trackr este pornit pentru organizație")}</b></span></label>
              <label className="field check"><input type="checkbox" name="maskTenants" defaultChecked={s.maskTenants} /> <span>{say("Hide tenant names from the AI", "Ascunde numele chiriașilor de AI")}</span></label>
              {ctx.canAdmin && <div className="bar"><button className="btn" type="submit">{say("Save", "Salvează")}</button></div>}
            </fieldset>
          </form>
          <p className="muted small">{s.enabled && s.enabledBy ? say(`Switched on by ${s.enabledBy} on ${date(s.enabledOn, L)}. `, `Pornit de ${s.enabledBy} pe ${date(s.enabledOn, L)}. `) : ""}{say(`Model: ${aiModel()}.`, `Model: ${aiModel()}.`)}{!ctx.canAdmin ? say(" Only an owner or asset manager can change this.", " Doar un proprietar sau administrator de active poate schimba.") : ""}</p>
        </section>
      </div>
    </>
  );
}
