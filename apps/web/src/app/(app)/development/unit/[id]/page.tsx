import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { inOrg, requireCtx } from "@/lib/context";
import { ACCEPT, listFiles, sizeLabel } from "@/lib/files";
import { date, money } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { SALE_STAGES, SALE_TYPES, stageClass, stageLabel, typeName } from "@/lib/sale-labels";
import { deleteFileAction } from "../../../debt/actions";
import { deleteUnitAction, moveToRentalAction, saveUnitAction } from "../../actions";

export default async function SaleUnitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sp = await searchParams;
  const say = sayer(ctx.locale);
  const data = await inOrg(ctx, async (tx) => {
    const [sale] = await tx.select().from(schema.developmentSale).where(and(eq(schema.developmentSale.id, id), isNull(schema.developmentSale.deletedAt)));
    if (!sale) return null;
    const [project] = await tx.select().from(schema.developmentProject).where(eq(schema.developmentProject.id, sale.projectId));
    const rentals = (await tx.select({ id: schema.property.id, name: schema.property.name, type: schema.property.type }).from(schema.property).where(isNull(schema.property.deletedAt)).orderBy(schema.property.name))
      .filter((p) => p.type !== "development" && p.type !== "land");
    const files = await listFiles(tx, "sale", id);
    const unit = sale.unitId ? (await tx.select({ id: schema.unit.id, propertyId: schema.unit.propertyId, code: schema.unit.code }).from(schema.unit).where(eq(schema.unit.id, sale.unitId)))[0] : null;
    return { sale, project: project!, rentals, files, unit };
  });
  if (!data) notFound();
  const { sale, project, rentals, files, unit } = data;
  const cur = project.currency;
  const list = Number(sale.listPrice);
  const area = sale.areaSqm == null ? null : Number(sale.areaSqm);
  const vat = sale.vatPct == null ? ctx.commercialVatPct : Number(sale.vatPct);
  const price = sale.agreedPrice == null ? list : Number(sale.agreedPrice);
  const exact = (v: number) => money(v, cur, ctx.locale, { compact: false });
  const f = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="field"><span>{label}</span>{input}{hint && <small className="muted">{hint}</small>}</label>
  );
  const ro = !ctx.canWrite || sale.stage === "withdrawn";

  return (
    <>
      <div className="crumbs"><Link href="/development">{say("Development", "Dezvoltare")}</Link> / <Link href={`/development/${project.id}`}>{project.name}</Link></div>
      <div className="page-head">
        <div className="grow">
          <h1>{sale.unitLabel} <span className={`badge ${stageClass[sale.stage]}`} style={{ verticalAlign: "middle" }}>{stageLabel(ctx.locale, sale.stage)}</span></h1>
          <p>{typeName(ctx.locale, sale.unitType)}{sale.rooms ? ` · ${sale.rooms} ${say("rooms", "camere")}` : ""}{area ? ` · ${area} ${say("sqm", "mp")}` : ""}{sale.floor ? ` · ${say("floor", "etaj")} ${sale.floor}` : ""}</p>
        </div>
        <div className="card" style={{ padding: "10px 14px" }}>
          <div className="muted small">{say("Price", "Preț")} {sale.agreedPrice ? say("agreed", "agreat") : say("list", "listă")}</div>
          <div className="big" style={{ fontSize: 22 }}>{exact(price)}</div>
          <div className="muted small">+ {say("VAT", "TVA")} {vat}% = {exact(price * (1 + vat / 100))}{area ? ` · ${exact(price / area)}/${say("sqm", "mp")}` : ""}</div>
        </div>
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {sale.stage === "withdrawn" && (
        <div className="notice">{say("This unit was taken off the market to be rented.", "Această unitate a fost scoasă de la vânzare pentru închiriere.")} {unit && <Link className="link" href={`/properties/${unit.propertyId}?unit=${unit.id}#unit`}>{say("Open it in rentals", "Deschide-o la închirieri")} ({unit.code})</Link>}</div>
      )}

      <form action={saveUnitAction} className="card" style={{ maxWidth: 980 }}>
        <input type="hidden" name="id" value={id} />
        <fieldset disabled={ro} style={{ border: 0, padding: 0, margin: 0 }}>
          <h2 style={{ marginTop: 0 }}>{say("Sale", "Vânzare")}</h2>
          <div className="form-grid">
            {f(say("Status", "Status"), <select name="stage" defaultValue={sale.stage === "withdrawn" ? "available" : sale.stage}>{SALE_STAGES.map((k) => <option key={k} value={k}>{stageLabel(ctx.locale, k)}</option>)}</select>)}
            {f(say("Buyer", "Cumpărător"), <input type="text" name="buyerName" defaultValue={sale.buyerName ?? ""} />, say("Name only, never the personal ID number", "Doar numele, niciodată CNP-ul"))}
            {f(say("Buyer phone / e-mail", "Telefon / e-mail cumpărător"), <input type="text" name="buyerContact" defaultValue={sale.buyerContact ?? ""} />)}
            {f(`${say("Agreed price", "Preț agreat")} (${cur})`, <input type="text" name="agreedPrice" inputMode="decimal" defaultValue={sale.agreedPrice ?? ""} />, say("Excl. VAT. Empty: the list price", "Fără TVA. Gol: prețul de listă"))}
            {f(`${say("Reservation deposit", "Avans rezervare")} (${cur})`, <input type="text" name="depositAmount" inputMode="decimal" defaultValue={sale.depositAmount ?? ""} />, say("At most 5% of the price for a reservation", "Cel mult 5% din preț la rezervare"))}
            {f(`${say("Collected so far", "Încasat până acum")} (${cur})`, <input type="text" name="collectedToDate" inputMode="decimal" defaultValue={sale.collectedToDate} />)}
            {f(say("Reserved on", "Rezervat la"), <input type="date" name="reservedOn" defaultValue={sale.reservedOn ?? ""} />)}
            {f(say("Reservation ends", "Rezervarea expiră"), <input type="date" name="reservedUntil" defaultValue={sale.reservedUntil ?? ""} />, say("Empty: 60 days after reserving", "Gol: 60 de zile de la rezervare"))}
            {f(say("Pre-contract signed", "Antecontract semnat"), <input type="date" name="preContractOn" defaultValue={sale.preContractOn ?? ""} />)}
            {f(say("Final contract signed", "Contract final semnat"), <input type="date" name="signedOn" defaultValue={sale.signedOn ?? ""} />)}
          </div>
          <h2>{say("Unit", "Unitate")}</h2>
          <div className="form-grid">
            {f(say("Unit", "Unitate"), <input type="text" name="unitLabel" required defaultValue={sale.unitLabel} />)}
            {f(say("Type", "Tip"), <select name="unitType" defaultValue={sale.unitType}>{SALE_TYPES.map((t) => <option key={t} value={t}>{typeName(ctx.locale, t)}</option>)}</select>)}
            {f(say("Building", "Bloc / corp"), <input type="text" name="building" defaultValue={sale.building ?? ""} />)}
            {f(say("Floor", "Etaj"), <input type="text" name="floor" defaultValue={sale.floor ?? ""} />)}
            {f(say("Rooms", "Camere"), <input type="text" name="rooms" inputMode="numeric" defaultValue={sale.rooms ?? ""} />)}
            {f(say("Usable sqm", "Mp utili"), <input type="text" name="areaSqm" inputMode="decimal" defaultValue={sale.areaSqm ?? ""} />)}
            {f(say("Balcony / terrace sqm", "Mp balcon / terasă"), <input type="text" name="outdoorSqm" inputMode="decimal" defaultValue={sale.outdoorSqm ?? ""} />)}
            {f(`${say("List price", "Preț listă")} (${cur}, ${say("excl. VAT", "fără TVA")})`, <input type="text" name="listPrice" required inputMode="decimal" defaultValue={sale.listPrice} />)}
            {f(say("VAT %", "TVA %"), <input type="text" name="vatPct" inputMode="decimal" defaultValue={sale.vatPct ?? ""} placeholder={String(ctx.commercialVatPct)} />, say("New homes: 21% since 1 Oct 2026", "Locuințe noi: 21% din 1 oct. 2026"))}
          </div>
          {f(say("Notes", "Note"), <textarea name="notes" rows={2} defaultValue={sale.notes ?? ""} />)}
          {!ro && f(say("Attach a reservation, pre-contract or contract", "Atașează rezervarea, antecontractul sau contractul"), <input type="file" name="file" accept={ACCEPT} />)}
          {!ro && <button className="btn primary" type="submit">{say("Save", "Salvează")}</button>}
        </fieldset>
      </form>

      <h2>{say("Documents", "Documente")}</h2>
      <div className="card">
        {files.length === 0 ? <p className="muted" style={{ margin: 0 }}>{say("No documents yet. Attach the reservation, pre-contract or contract with the form above.", "Niciun document. Atașează rezervarea, antecontractul sau contractul din formularul de mai sus.")}</p> : (
          <div className="files">
            {files.map((x) => (
              <div key={x.id} className="file">
                <span className="ic">{x.fileName.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
                <div style={{ minWidth: 0 }}><a className="link" href={`/api/files/${x.id}`} target="_blank" rel="noopener">{x.fileName}</a><div className="muted small">{sizeLabel(x.sizeBytes)} · {date(x.createdAt.toISOString(), ctx.locale)}</div></div>
                {ctx.canWrite && <form action={deleteFileAction}><input type="hidden" name="fileId" value={x.id} /><input type="hidden" name="back" value={`/development/unit/${id}`} /><ConfirmButton label={say("Delete", "Șterge")} message={say("Delete this file?", "Ștergi fișierul?")} /></form>}
              </div>
            ))}
          </div>
        )}
      </div>

      {ctx.canWrite && (sale.stage === "available" || sale.stage === "reserved") && (
        <>
          <h2 id="rent">{say("Rent it instead", "Închiriaz-o în loc să o vinzi")}</h2>
          <form action={moveToRentalAction} className="card" style={{ maxWidth: 980 }}>
            <input type="hidden" name="id" value={id} />
            <p className="muted" style={{ marginTop: 0 }}>{say("The unit leaves the sales list and becomes a rental unit, counted in occupancy, rent and yield. Add the tenant now, or leave it empty to list it as vacant.", "Unitatea iese din lista de vânzare și devine unitate de închiriat, inclusă în ocupare, chirii și randament. Adaugă chiriașul acum sau lasă gol ca să apară liberă.")}</p>
            <div className="form-grid">
              {f(say("Move to", "Mută în"), (
                <select name="target" defaultValue="new">
                  <option value="new">{say(`New: ${project.name} – rentals`, `Nou: ${project.name} – închirieri`)}</option>
                  {rentals.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              ))}
              {f(say("Tenant (optional)", "Chiriaș (opțional)"), <input type="text" name="tenantName" />)}
              {f(say("Monthly rent", "Chirie lunară"), <input type="text" name="rent" inputMode="decimal" />)}
              {f(say("Currency", "Valuta"), <select name="currency" defaultValue="EUR"><option>EUR</option><option>RON</option></select>)}
              {f(say("Service charge / month", "Taxe servicii / lună"), <input type="text" name="serviceCharge" inputMode="decimal" />)}
              {f(say("Lease starts", "Început contract"), <input type="date" name="start" defaultValue={today()} />)}
              {f(say("Lease ends", "Sfârșit contract"), <input type="date" name="end" />)}
            </div>
            <label className="bar" style={{ marginBottom: 10 }}><input type="checkbox" name="person" /> {say("The tenant is a private person", "Chiriașul este persoană fizică")}</label>
            <ConfirmButton className="btn primary" label={say("Move to rentals", "Mută la închiriere")} message={say("Take this unit off the sales list and move it to rentals?", "Scoți unitatea de la vânzare și o muți la închiriere?")} />
          </form>
        </>
      )}

      {ctx.canWrite && (
        <form action={deleteUnitAction} style={{ marginTop: 18 }}>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="projectId" value={project.id} />
          <ConfirmButton className="btn danger" label={say("Delete this unit", "Șterge unitatea")} message={say("Delete this unit from the development?", "Ștergi unitatea din proiect?")} />
        </form>
      )}
    </>
  );
}
