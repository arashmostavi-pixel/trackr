import { schema } from "@trackr/db";
import Link from "next/link";
import { TenantLink } from "@/components/tenant-link";
import { today } from "@trackr/domain";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { addUnitAction, changeLeaseAction, letUnitAction, removeUnitAction, saveUnitAction, splitUnitAction } from "@/app/(app)/properties/actions";
import { ConfirmButton } from "@/components/client-bits";
import { type Ctx, inOrg } from "@/lib/context";
import { date, num } from "@/lib/format";
import { sayer } from "@/lib/i18n";
import { openBreak } from "@/lib/leasing";

const useLabel = (say: (en: string, ro: string) => string, u: string) =>
  ({ office: say("Office", "Birou"), retail: say("Shop", "Comercial"), industrial: say("Industrial", "Industrial"), apartment: say("Apartment", "Apartament"), parking: say("Parking", "Parcare"), storage: say("Storage", "Depozitare"), other: say("Other", "Altul") })[u] ?? u;

const Field = ({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) => (
  <label className="field"><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>
);

/**
 * Everything that can be done to one unit, in plain words: change its details, change its lease,
 * split it (a tenant gives back part of the space), let it if empty, or remove it if never let.
 */
export async function UnitTools({ ctx, propertyId, unitId, open = false }: { ctx: Ctx; propertyId: string; unitId: string; open?: boolean }) {
  if (!ctx.canWrite) return null;
  const say = sayer(ctx.locale);
  const asOf = today();
  const data = await inOrg(ctx, async (tx) => {
    const [u] = await tx.select().from(schema.unit).where(and(eq(schema.unit.id, unitId), eq(schema.unit.propertyId, propertyId), isNull(schema.unit.deletedAt)));
    if (!u) return null;
    const [area] = await tx.select().from(schema.unitArea).where(and(eq(schema.unitArea.unitId, unitId), isNull(schema.unitArea.validTo), isNull(schema.unitArea.deletedAt)));
    const [erv] = await tx.select().from(schema.marketRent).where(and(eq(schema.marketRent.unitId, unitId), isNull(schema.marketRent.deletedAt))).orderBy(desc(schema.marketRent.validFrom)).limit(1);
    const [lease] = (await tx.execute<{ id: string; end_date: string; tenant: string; tenant_id: string; rent: number | null; currency: string | null; area: number }>(sql`
      select l.id, l.end_date::text, t.name as tenant, t.id as tenant_id, lu.area_sqm::float8 as area,
             (select rs.amount_per_month::float8 from rent_step rs where rs.lease_version_id = v.id and rs.deleted_at is null
                and rs.from_date <= greatest(${asOf}::date, v.effective_from) order by rs.from_date desc limit 1) as rent,
             (select rs.currency from rent_step rs where rs.lease_version_id = v.id and rs.deleted_at is null order by rs.from_date desc limit 1) as currency
      from lease_unit lu
      join lease_version v on v.id = lu.lease_version_id and v.deleted_at is null
      join lease l on l.id = v.lease_id and l.deleted_at is null
      join tenant t on t.id = l.tenant_id
      where lu.unit_id = ${unitId}::uuid and lu.deleted_at is null and lu.to_date >= ${asOf}::date
      order by lu.from_date limit 1`)).rows;
    const [hist] = (await tx.execute<{ n: number; free_from: string | null }>(sql`
      select count(*)::int as n, (max(to_date) + 1)::text as free_from from lease_unit where unit_id = ${unitId}::uuid and deleted_at is null`)).rows;
    const tenants = (await tx.select({ name: schema.tenant.name }).from(schema.tenant).where(isNull(schema.tenant.deletedAt)).orderBy(schema.tenant.name)).map((t) => t.name);
    const breakOn = lease ? await openBreak(tx, lease.id) : null;
    return { u, area, erv, lease, hist, tenants, breakOn };
  });
  if (!data) return null;
  const { u, area, erv, lease, hist, tenants, breakOn } = data;
  const total = area ? Number(area.glaSqm) : null;
  const ids = <><input type="hidden" name="propertyId" value={propertyId} /><input type="hidden" name="unitId" value={unitId} /></>;
  const box = { background: "var(--panel-2)" } as const;
  const two = { gridTemplateColumns: "1fr 1fr" } as const;
  const letFrom = hist?.free_from && hist.free_from > asOf ? hist.free_from : asOf;
  return (
    <details className="more" style={{ marginTop: 12 }} open={open}>
      <summary>{say("Change this unit or its lease", "Modifică spațiul sau contractul")}</summary>
      <div className="grid g2" style={{ marginTop: 8 }}>
        <form action={saveUnitAction} className="card" style={box}>
          <header><h3>{say("Unit details", "Detaliile spațiului")}</h3></header>
          {ids}
          <div className="form-grid" style={two}>
            <Field label={say("Name", "Denumire")}><input type="text" name="code" required defaultValue={u.code} /></Field>
            <Field label={say("Use", "Destinație")}><select name="useType" defaultValue={u.useType}>{schema.unitUse.enumValues.map((x) => <option key={x} value={x}>{useLabel(say, x)}</option>)}</select></Field>
            <Field label={say("Area (sqm), from today", "Suprafață (mp), de azi")}><input type="text" name="area" inputMode="decimal" defaultValue={area?.glaSqm ?? ""} /></Field>
            <Field label={say("Market rent per sqm / month", "Chirie de piață pe mp / lună")}><input type="text" name="erv" inputMode="decimal" placeholder={erv ? String(Number(erv.ervPerSqmMonth)) : ""} /></Field>
          </div>
          <input type="hidden" name="currency" value={erv?.currency ?? "EUR"} />
          <label className="bar" style={{ marginBottom: 10 }}><input type="checkbox" name="lettable" defaultChecked={u.lettable} /> {say("Can be let. Untick for common areas, technical rooms and own use", "Se poate închiria. Debifează pentru spații comune, tehnice și uz propriu")}</label>
          <div className="bar">
            <button className="btn primary" type="submit">{say("Save unit", "Salvează spațiul")}</button>
          </div>
        </form>

        {lease ? (
          <form action={changeLeaseAction} className="card" style={box}>
            <header><h3>{say("Lease", "Contract")}: <TenantLink id={lease.tenant_id} name={lease.tenant} /></h3><span className="sub">{say("ends", "expiră")} {date(lease.end_date, ctx.locale)}</span></header>
            {ids}<input type="hidden" name="leaseId" value={lease.id} />
            <div className="form-grid" style={two}>
              <Field label={say("New end date", "Dată nouă de expirare")}><input type="date" name="end" /></Field>
              <Field label={`${say("New monthly rent", "Chirie lunară nouă")} (${lease.currency ?? "EUR"})`}><input type="text" name="rent" inputMode="decimal" placeholder={lease.rent == null ? "" : String(lease.rent)} /></Field>
              <Field label={say("Applies from", "Se aplică de la")}><input type="date" name="from" defaultValue={asOf} /></Field>
              <Field label={say("Tenant can break on", "Chiriașul poate rezilia la")} hint={say("Clear it if the tenant gave up the break", "Golește dacă chiriașul a renunțat la reziliere")}><input type="date" name="breakOn" defaultValue={breakOn ?? ""} /></Field>
              <input type="hidden" name="breakWas" value={breakOn ?? ""} />
            </div>
            <p className="muted small">{say("A later end date extends the lease. An earlier one ends it early, and the tenant leaves. The old terms stay in the history.", "O dată mai târzie prelungește contractul. O dată mai devreme îl încheie mai repede, iar chiriașul pleacă. Condițiile vechi rămân în istoric.")}</p>
            <div className="bar"><button className="btn primary" type="submit">{say("Change lease", "Modifică contractul")}</button><Link className="btn" href={`/leases/${lease.id}`}>{say("Open the lease", "Deschide contractul")}</Link></div>
          </form>
        ) : (
          <form action={letUnitAction} className="card" style={box}>
            <header><h3>{say("Let this unit", "Închiriază spațiul")}</h3>{total != null && <span className="sub">{num(total, ctx.locale, 1)} {say("sqm", "mp")}</span>}</header>
            {ids}
            <datalist id="tenant-names">{tenants.map((t) => <option key={t} value={t} />)}</datalist>
            <div className="form-grid" style={two}>
              <Field label={say("Tenant", "Chiriaș")} hint={say("Pick an existing tenant or type a new name", "Alege un chiriaș existent sau scrie un nume nou")}><input type="text" name="tenantName" list="tenant-names" required /></Field>
              <Field label={say("Tax ID (CUI), optional", "CUI (opțional)")}><input type="text" name="taxId" /></Field>
              <Field label={say("Monthly rent", "Chirie lunară")}><input type="text" name="rent" inputMode="decimal" required /></Field>
              <Field label={say("Currency", "Valuta")}><select name="currency" defaultValue={lease === undefined && erv?.currency === "RON" ? "RON" : "EUR"}><option>EUR</option><option>RON</option></select></Field>
              <Field label={say("Service charge / month", "Taxe servicii / lună")}><input type="text" name="serviceCharge" inputMode="decimal" /></Field>
              <Field label={say("VAT % (optional)", "TVA % (opțional)")} hint={say("Empty: 0% residential, default rate commercial", "Gol: 0% rezidențial, cota implicită comercial")}><input type="text" name="vatPct" inputMode="decimal" /></Field>
              <Field label={say("Starts", "Început")}><input type="date" name="start" defaultValue={letFrom} /></Field>
              <Field label={say("Ends", "Sfârșit")}><input type="date" name="end" required /></Field>
            </div>
            <details className="more">
              <summary>{say("Deposit, break option, rent-free months", "Garanție, opțiune de reziliere, luni gratuite")}</summary>
              <div className="form-grid" style={two}>
                <Field label={say("Deposit or guarantee", "Garanție")}><input type="text" name="deposit" inputMode="decimal" /></Field>
                <Field label={say("Held as", "Sub formă de")}><select name="depositKind" defaultValue="cash_deposit"><option value="cash_deposit">{say("Cash deposit", "Depozit în bani")}</option><option value="bank_guarantee">{say("Bank guarantee", "Scrisoare de garanție bancară")}</option><option value="parent_guarantee">{say("Parent company guarantee", "Garanția companiei-mamă")}</option></select></Field>
                <Field label={say("Tenant can break on", "Chiriașul poate rezilia la")}><input type="date" name="breakOn" /></Field>
                <Field label={say("Rent-free months at the start", "Luni gratuite la început")}><input type="number" name="freeMonths" min={0} max={36} /></Field>
              </div>
            </details>
            <label className="bar" style={{ marginBottom: 10 }}><input type="checkbox" name="person" /> {say("The tenant is a private person", "Chiriașul este persoană fizică")}</label>
            {total == null ? <p className="notice warn">{say("Enter the unit's area first.", "Introdu întâi suprafața spațiului.")}</p> : <button className="btn primary" type="submit">{say("Let unit", "Închiriază")}</button>}
          </form>
        )}

        <form action={splitUnitAction} className="card" style={box}>
          <header><h3>{say("Split this unit", "Împarte spațiul")}</h3>{total != null && <span className="sub">{say("now", "acum")} {num(total, ctx.locale, 1)} {say("sqm", "mp")}</span>}</header>
          {ids}
          <p className="muted small" style={{ marginTop: 0 }}>
            {lease
              ? say(`For example ${lease.tenant} gives back part of the space. This unit keeps the area below and stays with ${lease.tenant}; the rest becomes a new empty unit you can let to someone else.`, `De exemplu ${lease.tenant} renunță la o parte din spațiu. Spațiul acesta păstrează suprafața de mai jos și rămâne la ${lease.tenant}; restul devine un spațiu nou liber, pe care îl poți închiria altcuiva.`)
              : say("Divide the space in two: this unit keeps the area below, the rest becomes a new empty unit.", "Împarte spațiul în două: acesta păstrează suprafața de mai jos, restul devine un spațiu nou liber.")}
          </p>
          <div className="form-grid" style={two}>
            <Field label={say("Area that stays here (sqm)", "Suprafața care rămâne aici (mp)")}><input type="text" name="keepArea" inputMode="decimal" required placeholder={total ? num(total / 2, ctx.locale, 1) : ""} /></Field>
            <Field label={say("Name of the new unit", "Denumirea spațiului nou")}><input type="text" name="newCode" required defaultValue={`${u.code}-B`} /></Field>
            <Field label={say("Area of the new unit (sqm)", "Suprafața spațiului nou (mp)")} hint={say("Empty: the rest", "Gol: restul")}><input type="text" name="newArea" inputMode="decimal" /></Field>
            <Field label={say("From", "De la")}><input type="date" name="from" defaultValue={asOf} /></Field>
            {lease && <Field label={`${say("Tenant's new monthly rent", "Chiria nouă a chiriașului")} (${lease.currency ?? "EUR"})`} hint={say("Empty: unchanged", "Gol: neschimbată")}><input type="text" name="newRent" inputMode="decimal" placeholder={lease.rent == null ? "" : String(lease.rent)} /></Field>}
          </div>
          <ConfirmButton className="btn primary" label={say("Split unit", "Împarte")} message={say("Split this unit in two?", "Împarți spațiul în două?")} />
        </form>

        {(hist?.n ?? 0) === 0 && (
          <form action={removeUnitAction} className="card" style={box}>
            <header><h3>{say("Remove this unit", "Elimină spațiul")}</h3></header>
            {ids}
            <p className="muted small" style={{ marginTop: 0 }}>{say("Only units never let can be removed, for example one added by mistake.", "Se pot elimina doar spațiile care nu au fost închiriate niciodată, de exemplu unul adăugat din greșeală.")}</p>
            <ConfirmButton className="btn danger" label={say("Remove unit", "Elimină spațiul")} message={say("Remove this unit?", "Elimini spațiul?")} />
          </form>
        )}
      </div>
    </details>
  );
}

/** Adds a unit to the property, for example space the imported Excel did not list. */
export async function AddUnit({ ctx, propertyId, open = false }: { ctx: Ctx; propertyId: string; open?: boolean }) {
  if (!ctx.canWrite) return null;
  const say = sayer(ctx.locale);
  const floors = await inOrg(ctx, async (tx) =>
    (await tx.execute<{ id: string; label: string; level: number }>(sql`
      select f.id, f.label, f.level from floor f join building b on b.id = f.building_id
      where b.property_id = ${propertyId}::uuid and f.deleted_at is null and b.deleted_at is null order by f.level, f.sort_order`)).rows,
  );
  return (
    <details className="more" id="add-unit" open={open} style={{ marginTop: 16 }}>
      <summary>+ {say("Add a unit that is missing from the import or newly built", "Adaugă un spațiu care lipsește din import sau este nou")}</summary>
      <form action={addUnitAction} className="card" style={{ marginTop: 8, maxWidth: 940 }}>
        <input type="hidden" name="propertyId" value={propertyId} />
        <div className="form-grid">
          <Field label={say("Name", "Denumire")}><input type="text" name="code" required placeholder="S-12" /></Field>
          <Field label={say("Area (sqm)", "Suprafață (mp)")}><input type="text" name="area" inputMode="decimal" required /></Field>
          <Field label={say("Use", "Destinație")}><select name="useType" defaultValue=""><option value="">{say("Same as the property", "Ca proprietatea")}</option>{schema.unitUse.enumValues.map((x) => <option key={x} value={x}>{useLabel(say, x)}</option>)}</select></Field>
          <Field label={say("Floor", "Etaj")}>
            <select name="floorId" defaultValue={floors[0]?.id ?? ""}>
              {floors.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              <option value="">{say("New floor…", "Etaj nou…")}</option>
            </select>
          </Field>
          <Field label={say("New floor name", "Denumire etaj nou")} hint={say("Only if you chose New floor", "Doar dacă ai ales Etaj nou")}><input type="text" name="floorLabel" placeholder={say("For example Floor 2", "De exemplu Etaj 2")} /></Field>
          <Field label={say("New floor level", "Nivel etaj nou")} hint={say("0 ground, 1, 2… or -1 basement", "0 parter, 1, 2… sau -1 subsol")}><input type="text" name="floorLevel" inputMode="numeric" /></Field>
          <Field label={say("Market rent per sqm / month (optional)", "Chirie de piață pe mp / lună (opțional)")}><input type="text" name="erv" inputMode="decimal" /></Field>
          <Field label={say("Currency", "Valuta")}><select name="currency" defaultValue="EUR"><option>EUR</option><option>RON</option></select></Field>
          <Field label={say("Exists since", "Există din")}><input type="date" name="from" defaultValue={today()} max={today()} /></Field>
        </div>
        <label className="bar" style={{ marginBottom: 10 }}><input type="checkbox" name="lettable" defaultChecked /> {say("Can be let", "Se poate închiria")}</label>
        <button className="btn primary" type="submit">{say("Add unit", "Adaugă spațiul")}</button>
        <span className="muted small" style={{ marginLeft: 10 }}>{say("It starts empty. Open it on the plan to let it.", "Pornește liber. Deschide-l pe plan ca să îl închiriezi.")}</span>
      </form>
    </details>
  );
}
