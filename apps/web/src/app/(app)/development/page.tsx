import Link from "next/link";
import { SheetBlock } from "@/components/sheet-block";
import { requireCtx } from "@/lib/context";
import { loadProjects } from "@/lib/development";
import { date, money, num, pct } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { addProjectAction } from "./actions";

/** Developments: every project's units for sale, what is sold and what is left. */
export default async function DevelopmentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const say = sayer(ctx.locale);
  const sp = await searchParams;
  const projects = await loadProjects(ctx);
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>{say("Development", "Dezvoltare")}</h1>
          <p>{say("Units built to sell: what is available, reserved, under pre-contract or sold, how fast it sells and what is left to collect. Prices exclude VAT.", "Unități construite pentru vânzare: ce e disponibil, rezervat, cu antecontract sau vândut, cât de repede se vinde și ce mai e de încasat. Prețurile sunt fără TVA.")}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={say("Development", "Dezvoltare")} locale={ctx.locale} />
        {ctx.canWrite && <Link className="btn" href="/import?template=sales_inventory">{say("Import price list from Excel", "Importă lista de prețuri din Excel")}</Link>}
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}

      {projects.length === 0 && (
        <div className="empty">
          <h3>{say("No developments yet", "Niciun proiect încă")}</h3>
          <p>{say("Add a development below, or import its price list from Excel. Use one row per unit with its number, type, floor, rooms, area, price and status.", "Adaugă un proiect mai jos sau importă lista de prețuri din Excel. Folosește un rând pe unitate, cu număr, tip, etaj, camere, suprafață, preț și status.")}</p>
        </div>
      )}

      <div className="grid g2" style={{ marginBottom: 14 }}>
        {projects.map(({ project, property, summary: s }) => (
          <Link key={project.id} href={`/development/${project.id}`} className="card" style={{ display: "block" }}>
            <header><h3>{project.name}</h3><span className="sub">{property.city ?? ""}{project.plannedCompletion ? ` · ${say("ready", "finalizare")} ${date(project.plannedCompletion, ctx.locale)}` : ""}</span></header>
            <div className="barlist" style={{ margin: "4px 0 10px" }}>
              <div className="row"><div className="track" style={{ display: "flex", overflow: "hidden" }}>
                {(["sold", "pre_contract", "reserved", "available"] as const).map((k) => (
                  <i key={k} title={k} style={{ position: "static", width: `${s.units - s.byStage.withdrawn > 0 ? (s.byStage[k] / (s.units - s.byStage.withdrawn)) * 100 : 0}%`, background: { sold: "var(--accent)", pre_contract: "var(--violet)", reserved: "var(--warn)", available: "var(--line-3)" }[k] }} />
                ))}
              </div></div>
            </div>
            <dl className="facts">
              <div><dt>{say("Sold or pre-contract", "Vândute / antecontract")}</dt><dd>{s.byStage.sold + s.byStage.pre_contract} / {s.units - s.byStage.withdrawn} · {pct(s.soldShare, ctx.locale, 0)}</dd></div>
              <div><dt>{say("Available", "Disponibile")}</dt><dd>{s.byStage.available}{s.byStage.reserved ? ` + ${s.byStage.reserved} ${say("reserved", "rezervate")}` : ""}</dd></div>
              <div><dt>{say("Stock at list price", "Stoc la preț de listă")}</dt><dd>{money(s.stockValue, project.currency, ctx.locale)}</dd></div>
              <div><dt>{say("Sales agreed", "Vânzări contractate")}</dt><dd>{money(s.soldValue, project.currency, ctx.locale)}</dd></div>
              <div><dt>{say("Left to collect", "De încasat")}</dt><dd>{money(s.toCollect, project.currency, ctx.locale)}</dd></div>
              <div><dt>{say("Sales pace", "Ritm vânzări")}</dt><dd>{num(s.pacePerMonth, ctx.locale, 1)} {say("/ month", "/ lună")}</dd></div>
            </dl>
          </Link>
        ))}
      </div>

      {ctx.canWrite && (
        <details className="more" open={projects.length === 0}>
        <summary>{say("Add a development", "Adaugă un proiect")}</summary>
        <form action={addProjectAction} className="card" style={{ marginTop: 8 }}>
          <div className="form-grid">
            <label className="field"><span>{say("Name", "Denumire")}</span><input type="text" name="name" required placeholder={say("For example Residence Nord", "De exemplu Rezidențial Nord")} /></label>
            <label className="field"><span>{say("City", "Oraș")}</span><input type="text" name="city" placeholder="București" /></label>
            <label className="field"><span>{say("Address", "Adresă")}</span><input type="text" name="address" /></label>
            <label className="field"><span>{say("Ready on", "Data finalizării")}</span><input type="date" name="plannedCompletion" /></label>
            <label className="field"><span>{say("Price currency", "Valuta prețurilor")}</span><select name="currency" defaultValue="EUR"><option>EUR</option><option>RON</option></select></label>
          </div>
          <button className="btn primary" type="submit">{say("Add development", "Adaugă proiectul")}</button>
        </form>
        </details>
      )}
    </>
  );
}
