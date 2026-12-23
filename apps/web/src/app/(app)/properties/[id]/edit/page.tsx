import { schema } from "@trackr/db";
import { placeOf, today } from "@trackr/domain";
import { and, desc, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { PropertyMap } from "@/components/property-map";
import { mapStyleUrl } from "@/lib/places";
import { inOrg, requireCtx } from "@/lib/context";
import { date, money } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";
import { deleteValuationAction, savePropertyAction } from "../../actions";

export default async function EditProperty({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  if (!ctx.canWrite) redirect(`/properties/${id}`);
  const sp = await searchParams;
  const say = sayer(ctx.locale);
  const data = await inOrg(ctx, async (tx) => {
    const [p] = await tx.select().from(schema.property).where(and(eq(schema.property.id, id), isNull(schema.property.deletedAt)));
    if (!p) return null;
    const values = await tx.select().from(schema.valuation).where(and(eq(schema.valuation.propertyId, id), isNull(schema.valuation.deletedAt))).orderBy(desc(schema.valuation.valuationDate));
    const [erv] = await tx.select().from(schema.marketRent).where(and(eq(schema.marketRent.propertyId, id), isNull(schema.marketRent.unitId), isNull(schema.marketRent.deletedAt))).orderBy(desc(schema.marketRent.validFrom)).limit(1);
    const companies = await tx.select({ id: schema.legalEntity.id, name: schema.legalEntity.name }).from(schema.legalEntity).where(isNull(schema.legalEntity.deletedAt)).orderBy(schema.legalEntity.name);
    return { p, values, erv, companies };
  });
  if (!data) notFound();
  const { p, values, erv, companies } = data;
  const latest = values[0];
  const spot = placeOf(p);
  const f = (label: string, input: React.ReactNode, hint?: string) => <label className="field"><span>{label}</span>{input}{hint && <small className="muted">{hint}</small>}</label>;
  return (
    <>
      <div className="crumbs"><Link href="/properties">{say("Properties", "Proprietăți")}</Link> / <Link href={`/properties/${id}`}>{p.name}</Link></div>
      <div className="page-head"><div className="grow"><h1>{say("Edit property", "Editează proprietatea")}</h1><p>{say("Change anything here; every change is kept in the audit log. A new value is added to the value history, so yields and LTV before today stay as they were.", "Modifică orice aici; fiecare schimbare rămâne în jurnalul de audit. O valoare nouă se adaugă în istoric, așa că randamentele și LTV-ul de dinainte rămân neschimbate.")}</p></div></div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      <form action={savePropertyAction} className="card" style={{ maxWidth: 940 }}>
        <input type="hidden" name="id" value={id} />
        <h2 style={{ marginTop: 0 }}>{say("Details", "Detalii")}</h2>
        <div className="form-grid">
          {f(say("Name", "Denumire"), <input type="text" name="name" required defaultValue={p.name} />)}
          {f(say("Type", "Tip"), <select name="type" defaultValue={p.type}>{schema.propertyType.enumValues.map((t) => <option key={t} value={t}>{typeLabel(ctx.locale, t)}</option>)}</select>, say("Development and land count in value and debt only", "Dezvoltarea și terenul contează doar la valoare și datorii"))}
          {f(say("City", "Oraș"), <input type="text" name="city" defaultValue={p.city ?? ""} />)}
          {f(say("Address", "Adresă"), <input type="text" name="address" defaultValue={p.address ?? ""} />)}
          {f(say("Land area (sqm)", "Suprafață teren (mp)"), <input type="text" name="landAreaSqm" inputMode="decimal" defaultValue={p.landAreaSqm ?? ""} />)}
          {f(say("Year built", "Anul construcției"), <input type="text" name="yearBuilt" inputMode="numeric" defaultValue={p.yearBuilt ?? ""} placeholder="2008" />)}
          {companies.length > 0 && f(say("Owning company", "Companie proprietară"), <select name="legalEntityId" defaultValue={p.legalEntityId ?? ""}><option value="">{say("Not set", "Nesetată")}</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>, say("Issues the invoices to its tenants", "Emite facturile către chiriași"))}
        </div>
        <h2 id="location">{say("Place on the map", "Locul pe hartă")}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{say("Click the map where the building stands, or paste its position: two numbers, or a Google Maps link. Left empty, the pin stands at the centre of the city.", "Dă click pe hartă acolo unde se află clădirea sau lipește poziția: două numere ori un link Google Maps. Dacă rămâne gol, reperul stă în centrul orașului.")}</p>
        <div className="form-grid">
          {f(say("Position", "Poziție"), <input type="text" name="coordinates" defaultValue={p.latitude && p.longitude ? `${Number(p.latitude)}, ${Number(p.longitude)}` : ""} placeholder="44.4268, 26.1025" />)}
        </div>
        <PropertyMap
          height={320} streets={mapStyleUrl()} pickField="coordinates"
          points={spot ? [{ id, name: p.name, lat: spot.lat, lng: spot.lng, approximate: spot.approximate, state: "none", lines: [] }] : []}
          labels={{ open: "", approximate: "", mapOf: say("Map: click to place the property", "Hartă: click pentru a așeza proprietatea"), failed: say("The map could not be drawn here. Paste the position instead.", "Harta nu a putut fi desenată aici. Lipește poziția."), outlineOnly: say("Street map unavailable: showing county outlines only.", "Harta străzilor nu este disponibilă: se văd doar contururile județelor.") }}
        />
        <h2>{say("Purchase", "Achiziție")}</h2>
        <div className="form-grid">
          {f(say("Purchase price", "Preț de achiziție"), <input type="text" name="acquisitionCost" inputMode="decimal" defaultValue={p.acquisitionCost ?? ""} placeholder="12.500.000" />, say("Used for yield on cost", "Folosit la randamentul pe cost"))}
          {f(say("Bought on", "Data achiziției"), <input type="date" name="acquisitionDate" defaultValue={p.acquisitionDate ?? ""} />)}
          {f(say("Currency", "Valuta"), <select name="currency" defaultValue={p.acquisitionCurrency ?? latest?.currency ?? "EUR"}><option>EUR</option><option>RON</option></select>, say("For the purchase price, the value and the market rent", "Pentru preț, valoare și chiria de piață"))}
        </div>
        <h2>{say("Current value", "Valoarea actuală")}</h2>
        <p className="muted" style={{ marginTop: 0 }}>{latest ? say(`Latest: ${money(Number(latest.value), latest.currency, ctx.locale, { compact: false })} on ${date(latest.valuationDate, ctx.locale)}. Enter a new value to update it.`, `Ultima: ${money(Number(latest.value), latest.currency, ctx.locale, { compact: false })} la ${date(latest.valuationDate, ctx.locale)}. Introdu o valoare nouă ca s-o actualizezi.`) : say("No value yet: yields and LTV need one.", "Nicio valoare încă: randamentele și LTV-ul au nevoie de ea.")}</p>
        <div className="form-grid">
          {f(say("New value", "Valoare nouă"), <input type="text" name="value" inputMode="decimal" placeholder={latest ? String(Number(latest.value)) : "15.000.000"} />)}
          {f(say("As of", "La data"), <input type="date" name="valueDate" defaultValue={today()} max={today()} />)}
          {f(say("Source", "Sursa"), <select name="valueKind" defaultValue="internal"><option value="internal">{say("Our own estimate", "Estimare proprie")}</option><option value="external">{say("Independent valuer", "Evaluator independent")}</option></select>)}
          {f(say("Valuer (optional)", "Evaluator (opțional)"), <input type="text" name="valuer" />)}
        </div>
        <h2>{say("Market rent", "Chiria de piață")}</h2>
        <div className="form-grid">
          {f(say("Market rent per sqm / month", "Chirie de piață pe mp / lună"), <input type="text" name="erv" inputMode="decimal" placeholder={erv ? String(Number(erv.ervPerSqmMonth)) : "14,50"} />, erv ? say(`Now ${erv.ervPerSqmMonth} ${erv.currency} since ${date(erv.validFrom, ctx.locale)}. Used for vacancy cost and under-renting.`, `Acum ${erv.ervPerSqmMonth} ${erv.currency} din ${date(erv.validFrom, ctx.locale)}. Folosită la costul spațiilor libere și chirii sub piață.`) : say("Used for vacancy cost and under-renting", "Folosită la costul spațiilor libere și chirii sub piață"))}
        </div>
        <div className="bar"><button className="btn primary" type="submit">{say("Save", "Salvează")}</button><Link className="btn" href={`/properties/${id}`}>{say("Cancel", "Renunță")}</Link></div>
      </form>

      <h2 id="values">{say("Value history", "Istoricul valorilor")}</h2>
      <div className="card scroll" style={{ maxWidth: 940 }}>
        {values.length === 0 ? <p className="muted" style={{ margin: 0 }}>–</p> : (
          <table className="tbl">
            <thead><tr><th>{say("Date", "Data")}</th><th className="num">{say("Value", "Valoare")}</th><th>{say("Source", "Sursa")}</th><th /></tr></thead>
            <tbody>
              {values.map((v) => (
                <tr key={v.id}>
                  <td>{date(v.valuationDate, ctx.locale)}</td>
                  <td className="num">{money(Number(v.value), v.currency, ctx.locale, { compact: false })}</td>
                  <td>{{ external: say("Independent valuer", "Evaluator independent"), internal: say("Own estimate", "Estimare proprie"), acquisition: say("Purchase", "Achiziție") }[v.kind]}{v.valuer ? ` · ${v.valuer}` : ""}</td>
                  <td><form action={deleteValuationAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="valuationId" value={v.id} /><ConfirmButton label={say("Remove", "Elimină")} message={say("Remove this value?", "Elimini această valoare?")} /></form></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
