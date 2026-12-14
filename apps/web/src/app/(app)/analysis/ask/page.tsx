import { AnalysisHead } from "@/components/analysis-head";
import { aiConfigured, aiModel, aiSettings } from "@/lib/ai";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { date } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { today } from "@trackr/domain";
import { saveAiAction } from "./actions";

/** How Ask Trackr works, what it sends, and the switch for the organization. The chat itself opens from the corner button. */
export default async function AskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const s = await aiSettings(ctx);
  const ds = await getDataset(ctx.orgId, ctx.userId, today());
  const configured = aiConfigured();
  return (
    <>
      <AnalysisHead tab="ask" locale={L} title={say("Ask Trackr", "Întreabă Trackr")} properties={ds.properties} propertyId={null}
        lede={say(
          "Questions in plain words, answered from your figures. Open it from the round button in the bottom-right corner of any page, or press Ctrl+J. It knows which page you are on, and its answers link to the pages where you can see or act on them.",
          "Întrebări în cuvinte simple, cu răspunsuri din cifrele tale. Deschide-l din butonul rotund din colțul din dreapta jos al oricărei pagini sau apasă Ctrl+J. Știe pe ce pagină ești, iar răspunsurile au legături spre paginile unde poți vedea sau acționa.",
        )} />
      {sp.saved && <div className="notice ok" role="status">{say("Saved.", "Salvat.")}</div>}
      {!configured && (
        <div className="notice" role="note">{say(
          "AI is not set up on this server. Add ANTHROPIC_API_KEY (from console.anthropic.com) to .env and restart. Optional: AI_MODEL to choose the model.",
          "AI-ul nu este configurat pe acest server. Adaugă ANTHROPIC_API_KEY (din console.anthropic.com) în .env și repornește. Opțional: AI_MODEL pentru a alege modelul.",
        )}</div>
      )}
      <div className="grid g2">
        <section className="card">
          <h2 className="sub-h">{say("For the organization", "Pentru organizație")}</h2>
          <form action={saveAiAction}>
            <fieldset disabled={!ctx.canAdmin} style={{ border: 0, padding: 0, margin: 0 }}>
              <label className="field check"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> <span><b>{say("Ask Trackr is on for this organization", "Întreabă Trackr este pornit pentru organizație")}</b></span></label>
              <label className="field check"><input type="checkbox" name="maskTenants" defaultChecked={s.maskTenants} /> <span>{say("Hide tenant names from the AI", "Ascunde numele chiriașilor de AI")}</span></label>
              {ctx.canAdmin && <div className="bar"><button className="btn primary" type="submit">{say("Save", "Salvează")}</button></div>}
            </fieldset>
          </form>
          <p className="muted small">{s.enabled && s.enabledBy ? say(`Switched on by ${s.enabledBy} on ${date(s.enabledOn, L)}. `, `Pornit de ${s.enabledBy} pe ${date(s.enabledOn, L)}. `) : ""}{say(`Model: ${aiModel()}.`, `Model: ${aiModel()}.`)}{!ctx.canAdmin ? say(" Only an owner or asset manager can change this.", " Doar un proprietar sau administrator de active poate schimba.") : ""}</p>
        </section>
        <section className="card">
          <h2 className="sub-h">{say("What is sent, and to whom", "Ce se trimite și cui")}</h2>
          <ul className="small coach-list">
            <li>{say("Your question, the page you are on, a short summary of the portfolio and the figures the answer needs go to Anthropic's API, which writes the answer.", "Întrebarea, pagina pe care ești, un scurt rezumat al portofoliului și cifrele necesare merg la API-ul Anthropic, care scrie răspunsul.")}</li>
            <li>{say("With tenant names hidden, each tenant is sent as a code such as Tenant 4F2A9C, names you type are swapped for codes, and the answer shows you the real names again. Contact details are never sent.", "Cu numele chiriașilor ascunse, fiecare chiriaș e trimis ca un cod, de exemplu Tenant 4F2A9C, numele pe care le scrii sunt înlocuite cu coduri, iar răspunsul îți arată din nou numele reale. Datele de contact nu se trimit niciodată.")}</li>
            <li>{say("Every number in an answer comes from Trackr's own calculations. The AI cannot change data or send anything.", "Fiecare număr dintr-un răspuns vine din calculele Trackr. AI-ul nu poate schimba date sau trimite ceva.")}</li>
            <li>{say("Conversations are kept only in your browser. Each question is written to the audit log without its text. Each user can give Ask Trackr notes to keep in mind, in the panel.", "Conversațiile se păstrează doar în browserul tău. Fiecare întrebare apare în jurnalul de audit, fără text. Fiecare utilizator poate da note de ținut minte, din panou.")}</li>
            <li>{say("Check your data-processing agreement with Anthropic before switching it on.", "Verifică acordul de prelucrare a datelor cu Anthropic înainte de pornire.")}</li>
          </ul>
        </section>
      </div>
    </>
  );
}
