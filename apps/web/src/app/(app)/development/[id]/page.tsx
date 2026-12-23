import { today } from "@trackr/domain";
import { SheetBlock } from "@/components/sheet-block";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TickAll } from "@/components/client-bits";
import { requireCtx } from "@/lib/context";
import { loadProject } from "@/lib/development";
import { date, money, num, pct } from "@/lib/format";
import { getDataset } from "@/lib/data";
import { sayer } from "@/lib/i18n";
import { SALE_STAGES, SALE_TYPES, stageClass, stageLabel, typeName } from "@/lib/sale-labels";
import { uploadAction } from "../../import/actions";
import { addUnitAction, repriceAction, setStageAction } from "../actions";

type SP = Record<string, string | string[] | undefined>;

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const say = sayer(ctx.locale);
  const data = await loadProject(ctx, id);
  if (!data) notFound();
  const { project, property, sales, summary: s } = data;
  const cur = project.currency;
  const show = typeof sp.show === "string" ? sp.show : "for_sale";
  const kind = typeof sp.type === "string" ? sp.type : "";
  const rows = sales.filter((r) =>
    (show === "all" ? true : show === "for_sale" ? r.stage === "available" || r.stage === "reserved" : r.stage === show) && (!kind || r.unitType === kind));
  const m = (v: number | null | undefined) => money(v, cur, ctx.locale);
  const exact = (v: number | null | undefined) => money(v, cur, ctx.locale, { compact: false });
  const back = `/development/${id}?show=${show}${kind ? `&type=${kind}` : ""}`;
  const filter = (k: string, v: string) => `/development/${id}?${new URLSearchParams({ show: k === "show" ? v : show, ...(k === "type" ? (v ? { type: v } : {}) : kind ? { type: kind } : {}) })}`;
  const types = [...new Set(sales.map((r) => r.unitType))];
  const asOf = today();
  const ds = await getDataset(ctx.orgId, ctx.userId, asOf);
  const value = ds.currency === cur ? ds.properties.find((p) => p.id === property.id)?.value ?? null : null;
  const worth = s.soldValue + s.stockValue;

  return (
    <>
      <div className="crumbs"><Link href="/development">{say("Development", "Dezvoltare")}</Link></div>
      <div className="page-head">
        <div className="grow">
          <h1>{project.name}</h1>
          <p>{[property.city, property.address].filter(Boolean).join(", ")}{project.plannedCompletion ? ` · ${say("ready", "finalizare")} ${date(project.plannedCompletion, ctx.locale)}` : ""} · {say("prices excl. VAT", "prețuri fără TVA")}</p>
        </div>
        <SheetBlock org={ctx.orgName} sheet={project.name} locale={ctx.locale} />
        <div className="bar">
          <a className="btn" href={`/api/export/development/${id}`}>{say("Download price list", "Descarcă lista de prețuri")}</a>
          <Link className="btn" href={`/properties/${property.id}/edit`}>{say("Edit details", "Editează detaliile")}</Link>
        </div>
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {typeof sp.saved === "string" && <div className="notice ok" role="status">{say(`${sp.saved} saved.`, `${sp.saved} salvat.`)}</div>}
      {typeof sp.added === "string" && <div className="notice ok" role="status">{say(`${sp.added} added.`, `${sp.added} adăugat.`)}</div>}
      {typeof sp.repriced === "string" && <div className="notice ok" role="status">{say(`New prices for ${sp.repriced} available units.`, `Prețuri noi pentru ${sp.repriced} unități disponibile.`)}</div>}
      {sp.created && <div className="notice ok" role="status">{say("Development created. Now import its price list or add units one by one.", "Proiect creat. Acum importă lista de prețuri sau adaugă unitățile pe rând.")}</div>}

      {(s.reservationsLapsed.length > 0 || s.reservationsExpiring.length > 0 || s.depositAboveCap.length > 0) && (
        <div className="notice warn">
          {s.reservationsLapsed.length > 0 && <div><b>{say("Reservation ended:", "Rezervare expirată:")}</b> {s.reservationsLapsed.map((r) => r.unitLabel).join(", ")}. {say("Sign a pre-contract or put the unit back on sale.", "Semnează antecontractul sau repune unitatea la vânzare.")}</div>}
          {s.reservationsExpiring.length > 0 && <div><b>{say("Reservation ends within 7 days:", "Rezervare care expiră în 7 zile:")}</b> {s.reservationsExpiring.map((r) => `${r.unitLabel}, ${say("until", "până la")} ${date(r.reservedUntil, ctx.locale)}`).join(", ")}</div>}
          {s.depositAboveCap.length > 0 && <div><b>{say("Reservation deposit above 5% of the price:", "Avans de rezervare peste 5% din preț:")}</b> {s.depositAboveCap.map((r) => r.unitLabel).join(", ")}. {say("The 2025 law caps the deposit at 5% and the reservation at 60 days.", "Legea din 2025 limitează avansul la 5% și rezervarea la 60 de zile.")}</div>}
        </div>
      )}

      {value != null && worth > 0 && value > worth * 1.02 && (
        <div className="notice warn">{say(`The recorded value is ${m(value)}, more than everything sold and still for sale at list price (${m(worth)}). Check the valuation: loan to value and net asset value use it.`, `Valoarea înregistrată este ${m(value)}, mai mare decât tot ce s-a vândut și ce este încă de vânzare la prețul de listă (${m(worth)}). Verifică evaluarea: gradul de îndatorare și activul net o folosesc.`)}</div>
      )}

      <div className="kpis" style={{ marginBottom: 14, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        <div className="kpi"><div className="lab">{say("Sold or pre-contract", "Vândute / antecontract")}</div><div className="val">{pct(s.soldShare, ctx.locale, 0)}</div><div className="sub">{s.byStage.sold + s.byStage.pre_contract} {say("of", "din")} {s.units - s.byStage.withdrawn} {say("units", "unități")}</div></div>
        <div className="kpi"><div className="lab">{say("Still for sale", "Încă de vânzare")}</div><div className="val">{s.stockUnits}</div><div className="sub">{num(s.stockSqm, ctx.locale)} {say("sqm", "mp")} · {m(s.stockValue)}</div></div>
        <div className="kpi"><div className="lab">{say("Sales agreed", "Vânzări contractate")}</div><div className="val">{m(s.soldValue)}</div><div className="sub">{say("Discount from list", "Discount față de listă")} {pct(s.discount == null ? null : -s.discount, ctx.locale)}</div></div>
        <div className="kpi"><div className="lab">{say("Price per sqm", "Preț pe mp")}</div><div className="val">{money(s.avgSoldPerSqm, cur, ctx.locale, { compact: false })}</div><div className="sub">{say("sold", "vândut")} · {say("list now", "listă acum")} {money(s.avgListPerSqm, cur, ctx.locale, { compact: false })}</div></div>
        <div className="kpi"><div className="lab">{say("Collected", "Încasat")}</div><div className="val">{m(s.collected)}</div><div className="sub">{m(s.toCollect)} {say("left to collect", "de încasat")}</div></div>
        <div className="kpi"><div className="lab">{say("Sales pace", "Ritm vânzări")}</div><div className="val">{num(s.pacePerMonth, ctx.locale, 1)}<span className="unit"> {say("/ month", "/ lună")}</span></div><div className="sub">{s.monthsOfStock == null ? say("No sales in 6 months", "Nicio vânzare în 6 luni") : say(`about ${Math.ceil(s.monthsOfStock)} months to sell out`, `circa ${Math.ceil(s.monthsOfStock)} luni până la epuizare`)}</div></div>
      </div>

      <nav className="tabs">
        {[["for_sale", say("For sale", "De vânzare")], ...SALE_STAGES.map((k) => [k, stageLabel(ctx.locale, k)]), ["withdrawn", stageLabel(ctx.locale, "withdrawn")], ["all", say("All", "Toate")]].map(([k, label]) => {
          const n = k === "all" ? sales.length : k === "for_sale" ? s.stockUnits : s.byStage[k as keyof typeof s.byStage];
          if (k === "withdrawn" && !n) return null;
          return <Link key={k} href={filter("show", k!)} className={show === k ? "on" : undefined}>{label} ({n})</Link>;
        })}
        {types.length > 1 && (
          <span className="bar" style={{ marginLeft: "auto", gap: 4 }}>
            <Link href={filter("type", "")} className={!kind ? "on" : undefined}>{say("All types", "Toate tipurile")}</Link>
            {types.map((t) => <Link key={t} href={filter("type", t)} className={kind === t ? "on" : undefined}>{typeName(ctx.locale, t)}</Link>)}
          </span>
        )}
      </nav>

      {sales.length === 0 ? (
        <div className="empty">
          <h3>{say("No units yet", "Nicio unitate încă")}</h3>
          <p>{say("Upload the price list as Excel: one row per unit with its number, type, floor, rooms, area, price and status. Download the template from the Import page if you need one.", "Încarcă lista de prețuri în Excel: un rând pe unitate cu număr, tip, etaj, camere, suprafață, preț și status. Șablonul se descarcă din pagina Import.")}</p>
        </div>
      ) : (
        <form action={setStageAction}>
          <input type="hidden" name="back" value={back} />
          {ctx.canWrite && (
            <div className="bar" style={{ marginBottom: 8 }}>
              <TickAll name="saleId" label={say("Tick all shown", "Bifează tot")} />
              <span className="muted">{say("Set ticked units to", "Schimbă unitățile bifate în")}</span>
              <select name="stage" aria-label={say("New status", "Status nou")} defaultValue="" required>
                <option value="" disabled>{say("New status", "Status nou")}</option>
                {SALE_STAGES.map((k) => <option key={k} value={k}>{stageLabel(ctx.locale, k)}</option>)}
              </select>
              <button className="btn primary" type="submit">{say("Change status", "Schimbă statusul")}</button>
              <span className="muted small">{say("Open a unit to add the buyer, price and dates, or to rent it instead.", "Deschide o unitate pentru cumpărător, preț și date, sau ca să o închiriezi.")}</span>
            </div>
          )}
          <div className="card scroll">
            <table className="tbl">
              <thead>
                <tr>
                  {ctx.canWrite && <th />}
                  <th>{say("Unit", "Unitate")}</th>
                  <th>{say("Type", "Tip")}</th>
                  <th>{say("Floor", "Etaj")}</th>
                  <th className="num">{say("Rooms", "Camere")}</th>
                  <th className="num">{say("sqm", "mp")}</th>
                  <th className="num">{say("List price", "Preț listă")}</th>
                  <th className="num">{say("Per sqm", "Pe mp")}</th>
                  <th>{say("Status", "Status")}</th>
                  <th>{say("Buyer", "Cumpărător")}</th>
                  <th className="num">{say("Sale price", "Preț vânzare")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const area = r.areaSqm == null ? null : Number(r.areaSqm);
                  const lapsed = r.stage === "reserved" && r.reservedUntil != null && r.reservedUntil < asOf;
                  return (
                    <tr key={r.id}>
                      {ctx.canWrite && <td>{r.stage !== "withdrawn" && <input type="checkbox" name="saleId" value={r.id} aria-label={r.unitLabel} />}</td>}
                      <td><Link className="link" href={`/development/unit/${r.id}`}><b>{r.building && !r.unitLabel.startsWith(r.building) ? `${r.building} · ` : ""}{r.unitLabel}</b></Link></td>
                      <td>{typeName(ctx.locale, r.unitType)}</td>
                      <td>{r.floor ?? "–"}</td>
                      <td className="num">{r.rooms ?? "–"}</td>
                      <td className="num">{num(area, ctx.locale, 1)}</td>
                      <td className="num">{exact(Number(r.listPrice))}</td>
                      <td className="num">{area ? exact(Number(r.listPrice) / area) : "–"}</td>
                      <td><span className={`badge ${stageClass[r.stage]}`}>{stageLabel(ctx.locale, r.stage)}</span>{r.stage === "reserved" && r.reservedUntil && <div className={`small ${lapsed ? "neg" : "muted"}`}>{say("until", "până la")} {date(r.reservedUntil, ctx.locale)}</div>}</td>
                      <td>{r.buyerName ?? ""}</td>
                      <td className="num">{r.agreedPrice ? exact(Number(r.agreedPrice)) : ""}</td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <tr><td colSpan={11} className="muted">{say("No units here.", "Nicio unitate aici.")}</td></tr>}
              </tbody>
            </table>
          </div>
        </form>
      )}

      {ctx.canWrite && (
        <div className="grid g3" style={{ marginTop: 16 }}>
          <form action={uploadAction} className="card">
            <header><h3>{say("Update from Excel", "Actualizează din Excel")}</h3></header>
            <input type="hidden" name="template" value="sales_inventory" />
            <input type="hidden" name="propertyId" value={property.id} />
            <p className="muted small" style={{ marginTop: 0 }}>{say("New units are added; existing ones get the new prices and details. Status changes only if the file has a status column.", "Unitățile noi se adaugă; cele existente primesc prețurile și detaliile noi. Statusul se schimbă doar dacă fișierul are coloana de status.")}</p>
            <div className="bar"><input type="file" name="file" accept=".xlsx,.xls,.csv" required aria-label={say("Price list file", "Fișierul cu prețuri")} /><button className="btn primary" type="submit">{say("Upload", "Încarcă")}</button></div>
          </form>
          <form action={addUnitAction} className="card">
            <header><h3>{say("Add a unit", "Adaugă o unitate")}</h3></header>
            <input type="hidden" name="projectId" value={id} />
            <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <label className="field"><span>{say("Unit", "Unitate")}</span><input type="text" name="unitLabel" required placeholder="A1.04" /></label>
              <label className="field"><span>{say("Type", "Tip")}</span><select name="unitType">{SALE_TYPES.map((t) => <option key={t} value={t}>{typeName(ctx.locale, t)}</option>)}</select></label>
              <label className="field"><span>{say("Floor", "Etaj")}</span><input type="text" name="floor" /></label>
              <label className="field"><span>{say("Rooms", "Camere")}</span><input type="text" name="rooms" inputMode="numeric" /></label>
              <label className="field"><span>{say("Usable sqm", "Mp utili")}</span><input type="text" name="areaSqm" inputMode="decimal" /></label>
              <label className="field"><span>{say("List price", "Preț listă")} ({cur})</span><input type="text" name="listPrice" required inputMode="decimal" /></label>
            </div>
            <button className="btn" type="submit">{say("Add unit", "Adaugă unitatea")}</button>
          </form>
          <form action={repriceAction} className="card">
            <header><h3>{say("Change prices", "Modifică prețurile")}</h3></header>
            <input type="hidden" name="projectId" value={id} />
            <p className="muted small" style={{ marginTop: 0 }}>{say("Raise or lower the list price of every available unit by a percentage. Reserved and sold units keep their price.", "Crește sau scade prețul de listă al tuturor unităților disponibile cu un procent. Cele rezervate și vândute își păstrează prețul.")}</p>
            <div className="bar">
              <input type="text" name="pct" inputMode="decimal" placeholder="+3 / -2,5" style={{ width: 90 }} aria-label="%" /> %
              <select name="unitType" aria-label={say("Which units", "Ce unități")}><option value="">{say("All types", "Toate tipurile")}</option>{types.map((t) => <option key={t} value={t}>{typeName(ctx.locale, t)}</option>)}</select>
              <button className="btn" type="submit">{say("Apply", "Aplică")}</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
