import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { changeLeaseAction, saveUnitAction } from "@/app/(app)/properties/actions";
import { type Ctx, inOrg } from "@/lib/context";
import { date } from "@/lib/format";
import { sayer } from "@/lib/i18n";

/** Change a unit (name, use, area, market rent) and its lease (extend, end early, new rent) in place. */
export async function UnitTools({ ctx, propertyId, unitId, open = false }: { ctx: Ctx; propertyId: string; unitId: string; open?: boolean }) {
  if (!ctx.canWrite) return null;
  const say = sayer(ctx.locale);
  const asOf = today();
  const data = await inOrg(ctx, async (tx) => {
    const [u] = await tx.select().from(schema.unit).where(and(eq(schema.unit.id, unitId), eq(schema.unit.propertyId, propertyId), isNull(schema.unit.deletedAt)));
    if (!u) return null;
    const [area] = await tx.select().from(schema.unitArea).where(and(eq(schema.unitArea.unitId, unitId), isNull(schema.unitArea.validTo), isNull(schema.unitArea.deletedAt)));
    const [erv] = await tx.select().from(schema.marketRent).where(and(eq(schema.marketRent.unitId, unitId), isNull(schema.marketRent.deletedAt))).orderBy(desc(schema.marketRent.validFrom)).limit(1);
    const [lease] = (await tx.execute<{ id: string; end_date: string; tenant: string; rent: number | null; currency: string | null }>(sql`
      select l.id, l.end_date::text, t.name as tenant,
             (select rs.amount_per_month::float8 from rent_step rs where rs.lease_version_id = v.id and rs.deleted_at is null
                and rs.from_date <= greatest(${asOf}::date, v.effective_from) order by rs.from_date desc limit 1) as rent,
             (select rs.currency from rent_step rs where rs.lease_version_id = v.id and rs.deleted_at is null order by rs.from_date desc limit 1) as currency
      from lease_unit lu
      join lease_version v on v.id = lu.lease_version_id and v.deleted_at is null
      join lease l on l.id = v.lease_id and l.deleted_at is null
      join tenant t on t.id = l.tenant_id
      where lu.unit_id = ${unitId}::uuid and lu.deleted_at is null and lu.to_date >= ${asOf}::date
      order by lu.from_date desc limit 1`)).rows;
    return { u, area, erv, lease };
  });
  if (!data) return null;
  const { u, area, erv, lease } = data;
  const f = (label: string, input: React.ReactNode) => <label className="field"><span>{label}</span>{input}</label>;
  return (
    <details className="more" style={{ marginTop: 12 }} open={open}>
      <summary>{say("Change this unit or its lease", "Modifică spațiul sau contractul")}</summary>
      <div className="grid g2" style={{ marginTop: 8 }}>
        <form action={saveUnitAction} className="card" style={{ background: "var(--panel-2)" }}>
          <header><h3>{say("Unit", "Spațiu")}</h3></header>
          <input type="hidden" name="propertyId" value={propertyId} /><input type="hidden" name="unitId" value={unitId} />
          <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
            {f(say("Name", "Denumire"), <input type="text" name="code" required defaultValue={u.code} />)}
            {f(say("Use", "Destinație"), <select name="useType" defaultValue={u.useType}>{schema.unitUse.enumValues.map((x) => <option key={x} value={x}>{x}</option>)}</select>)}
            {f(say("Area (sqm), from today", "Suprafață (mp), de azi"), <input type="text" name="area" inputMode="decimal" defaultValue={area?.glaSqm ?? ""} />)}
            {f(say("Market rent per sqm / month", "Chirie de piață pe mp / lună"), <input type="text" name="erv" inputMode="decimal" placeholder={erv ? String(Number(erv.ervPerSqmMonth)) : ""} />)}
          </div>
          <input type="hidden" name="currency" value={erv?.currency ?? "EUR"} />
          <label className="bar" style={{ marginBottom: 10 }}><input type="checkbox" name="lettable" defaultChecked={u.lettable} /> {say("Can be let (untick for common areas, technical rooms, own use)", "Se poate închiria (debifează pentru spații comune, tehnice, uz propriu)")}</label>
          <button className="btn primary" type="submit">{say("Save unit", "Salvează spațiul")}</button>
        </form>
        {lease ? (
          <form action={changeLeaseAction} className="card" style={{ background: "var(--panel-2)" }}>
            <header><h3>{say("Lease", "Contract")}: {lease.tenant}</h3><span className="sub">{say("ends", "expiră")} {date(lease.end_date, ctx.locale)}</span></header>
            <input type="hidden" name="propertyId" value={propertyId} /><input type="hidden" name="unitId" value={unitId} /><input type="hidden" name="leaseId" value={lease.id} />
            <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
              {f(say("New end date", "Dată nouă de expirare"), <input type="date" name="end" />)}
              {f(`${say("New monthly rent", "Chirie lunară nouă")} (${lease.currency ?? "EUR"})`, <input type="text" name="rent" inputMode="decimal" placeholder={lease.rent == null ? "" : String(lease.rent)} />)}
              {f(say("Applies from", "Se aplică de la"), <input type="date" name="from" defaultValue={asOf} />)}
            </div>
            <p className="muted small">{say("A later end date extends the lease; an earlier one ends it early. The old terms stay in the history until the day before.", "O dată mai târzie prelungește contractul; una mai devreme îl încheie mai repede. Condițiile vechi rămân în istoric până în ziua dinainte.")}</p>
            <button className="btn primary" type="submit">{say("Change lease", "Modifică contractul")}</button>
          </form>
        ) : (
          <div className="card" style={{ background: "var(--panel-2)" }}>
            <header><h3>{say("No lease", "Fără contract")}</h3></header>
            <p className="muted" style={{ marginTop: 0 }}>{say("To let this unit, add the tenant in the rent roll and import it, or add a lease under Data.", "Pentru a închiria spațiul, adaugă chiriașul în situația chiriilor și importă, sau adaugă un contract din Date.")}</p>
            <a className="btn" href="/data/lease">{say("Add a lease", "Adaugă un contract")}</a>
          </div>
        )}
      </div>
    </details>
  );
}
