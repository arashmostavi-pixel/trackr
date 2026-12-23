import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { and, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { type Ctx, inOrg } from "@/lib/context";
import { COST_LINES } from "@/lib/efactura";
import { ACCEPT, listFiles } from "@/lib/files";
import { sayer } from "@/lib/i18n";
import { deleteCostAction, saveCostAction } from "./actions";

/** One cost, new or being corrected. Only the property, the kind and the amount are needed; the rest has a sensible answer. */
export async function CostForm({ ctx, id, propertyId, error }: { ctx: Ctx; id?: string; propertyId?: string | null; error?: string | null }) {
  const L = ctx.locale;
  const say = sayer(L);
  const now = today();
  const { props, suppliers, row, files } = await inOrg(ctx, async (tx) => {
    const props = await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property).where(isNull(schema.property.deletedAt)).orderBy(schema.property.name);
    const suppliers = await tx.select({ name: schema.supplier.name }).from(schema.supplier).where(isNull(schema.supplier.deletedAt)).orderBy(schema.supplier.name).limit(2000);
    const [row] = id ? await tx.select({ e: schema.expense, line: schema.expenseCategory.pnlLine, supplier: schema.supplier.name }).from(schema.expense)
      .innerJoin(schema.expenseCategory, eq(schema.expenseCategory.id, schema.expense.categoryId)).leftJoin(schema.supplier, eq(schema.supplier.id, schema.expense.supplierId))
      .where(and(eq(schema.expense.id, id), isNull(schema.expense.deletedAt))) : [];
    return { props, suppliers, row, files: id ? await listFiles(tx, "expense", id) : [] };
  });
  if (id && !row) return null;
  const e = row?.e;
  const dup = !!error && /already recorded|deja înregistrată/.test(error);
  return (
    <form action={saveCostAction} className="card cost-form">
      {id && <input type="hidden" name="id" value={id} />}
      {error && <div className="notice err" role="alert">{error}</div>}
      <div className="form-grid">
        <label className="field"><span>{say("Property", "Proprietate")}</span><select name="propertyId" required defaultValue={e?.propertyId ?? propertyId ?? (props.length === 1 ? props[0]!.id : "")}><option value="" disabled>{say("Choose", "Alege")}</option>{props.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="field"><span>{say("What for", "Pentru ce")}</span><select name="costLine" required defaultValue={row?.line ?? ""}><option value="" disabled>{say("Choose", "Alege")}</option>{COST_LINES.map(([k, en, ro]) => <option key={k} value={k}>{L === "ro" ? ro : en}</option>)}</select></label>
        <label className="field"><span>{say("Supplier", "Furnizor")}</span><input type="text" name="supplier" list="suppliers" defaultValue={row?.supplier ?? ""} maxLength={200} autoComplete="off" /></label>
        <datalist id="suppliers">{suppliers.map((s) => <option key={s.name} value={s.name} />)}</datalist>
      </div>
      <div className="form-grid">
        <label className="field"><span>{say("Amount without VAT", "Suma fără TVA")}</span><input type="text" name="net" inputMode="decimal" required defaultValue={e ? e.netAmount : ""} /></label>
        <label className="field"><span>{say("Currency", "Moneda")}</span><select name="currency" defaultValue={e?.currency ?? "RON"}><option>RON</option><option>EUR</option></select></label>
        {e ? <label className="field"><span>{say("VAT amount", "Suma TVA")}</span><input type="text" name="vat" inputMode="decimal" defaultValue={e.vatAmount} /></label>
          : <label className="field"><span>{say("VAT %", "TVA %")}</span><input type="text" name="vatPct" inputMode="decimal" defaultValue={String(ctx.commercialVatPct)} /></label>}
        <label className="field"><span>{say("Invoice date", "Data facturii")}</span><input type="date" name="invoiceDate" defaultValue={e?.invoiceDate ?? now} /></label>
        <label className="field"><span>{say("Invoice number", "Numărul facturii")}</span><input type="text" name="invoiceNo" defaultValue={e?.invoiceNo ?? ""} maxLength={100} /></label>
      </div>
      <details className="more" open={!!e}>
        <summary>{say("Period, payment and other details", "Perioadă, plată și alte detalii")}</summary>
        <div className="form-grid">
          <label className="field"><span>{say("Covers from", "Acoperă de la")}</span><input type="date" name="serviceFrom" defaultValue={e?.serviceFrom ?? ""} /></label>
          <label className="field"><span>{say("Covers to", "Până la")}</span><input type="date" name="serviceTo" defaultValue={e?.serviceTo ?? ""} /></label>
          <label className="field"><span>{say("Pay by", "Scadență")}</span><input type="date" name="dueDate" defaultValue={e?.dueDate ?? ""} /></label>
          <label className="field"><span>{say("Paid on", "Plătit pe")}</span><input type="date" name="paidOn" max={now} defaultValue={e?.paidOn ?? ""} /></label>
        </div>
        <p className="muted small">{say("Without a period, the cost counts in the month of the invoice. A yearly policy with its own period is spread over the year.", "Fără perioadă, costul se consideră în luna facturii. O poliță anuală cu perioada ei se împarte pe tot anul.")}</p>
        <label className="check"><input type="checkbox" name="recoverable" defaultChecked={e?.recoverable ?? false} /> {say("Can be charged on to tenants", "Se poate recupera de la chiriași")}</label>
        <label className="check"><input type="checkbox" name="capex" defaultChecked={e?.nature === "capex"} /> {say("An investment in the building, not a running cost", "Investiție în clădire, nu cost curent")}</label>
      </details>
      <label className="field" style={{ maxWidth: 420, marginTop: 10 }}><span>{say("Invoice or receipt (PDF, photo)", "Factură sau bon (PDF, poză)")}</span><input type="file" name="file" accept={ACCEPT} /></label>
      {files.length > 0 && <p className="small">{files.map((x) => <a key={x.id} className="link" href={`/api/files/${x.id}`} target="_blank" rel="noreferrer">{x.fileName}</a>)}</p>}
      {dup && <label className="check"><input type="checkbox" name="again" /> {say("Record it anyway", "Înregistreaz-o oricum")}</label>}
      <div className="bar" style={{ marginTop: 16 }}>
        <button className="btn primary" type="submit">{id ? say("Save changes", "Salvează modificările") : say("Record cost", "Înregistrează costul")}</button>
        {!id && <button className="btn" type="submit" name="next" value="another">{say("Record and add another", "Înregistrează și adaugă altul")}</button>}
        <Link className="btn" href="/costs">{say("Cancel", "Renunță")}</Link>
        {id && <span className="grow" />}
        {id && <button className="btn danger" type="submit" formAction={deleteCostAction} formNoValidate>{say("Delete", "Șterge")}</button>}
      </div>
    </form>
  );
}
