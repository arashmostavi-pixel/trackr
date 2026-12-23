import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireCtx } from "@/lib/context";
import { date, num } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { loadBatch } from "@/lib/import-batch";
import { saveMappingAction } from "../actions";

/** The figure summed in the fourth tile, per template. */
const TOTAL: Record<string, { key: string; en: string; ro: string }> = {
  rent_roll: { key: "rent", en: "Rent / month", ro: "Chirie / lună" },
  expenses: { key: "netAmount", en: "Total without VAT", ro: "Total fără TVA" },
  valuations: { key: "value", en: "Total value", ro: "Valoare totală" },
  budgets: { key: "amount", en: "Total budgeted", ro: "Total bugetat" },
  loans: { key: "facility", en: "Total facilities", ro: "Total facilități" },
  loan_schedule: { key: "principal", en: "Total principal", ro: "Total principal" },
  bank_statement: { key: "amount", en: "Net movement", ro: "Mișcare netă" },
  sales_inventory: { key: "listPrice", en: "List value", ro: "Valoare listă" },
  property_risk: { key: "sumInsured", en: "Total sum insured", ro: "Total sumă asigurată" },
};

const EXTRAS: Record<string, { en: string; ro: string }> = {
  tenantsCreated: { en: "tenants created", ro: "chiriași creați" },
  unitsCreated: { en: "units created", ro: "unități create" },
  vacantUnits: { en: "vacant units", ro: "unități libere" },
  categoriesCreated: { en: "categories created", ro: "categorii create" },
  suppliersCreated: { en: "suppliers created", ro: "furnizori creați" },
  budgetsCreated: { en: "budgets created", ro: "bugete create" },
};

const LINES: Record<string, string> = {
  rental_income: "Chirii / Rent", service_charge_income: "Taxe servicii / Service charges", other_income: "Alte venituri / Other income",
  utilities: "Utilități / Utilities", maintenance: "Mentenanță / Maintenance", cleaning_security: "Curățenie, pază / Cleaning, security",
  property_management: "Administrare / Management", insurance: "Asigurare / Insurance", property_tax: "Impozit / Property tax",
  marketing_leasing: "Marketing, comisioane / Marketing, leasing", other_opex: "Alte cheltuieli / Other costs",
};

export default async function ImportBatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const L = ctx.locale;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const loaded = await loadBatch(ctx, id);
  if (!loaded) notFound();
  const { batch, sheet, state, property, template, importCtx } = loaded;
  const done = (await searchParams).done === "1";
  const applied = batch.status === "applied";
  const missing = template.missing(state.mapping);
  const v = template.validate(sheet, state.mapping, importCtx);
  const errors = v.issues.filter((i) => i.severity === "error");
  const warnings = v.issues.filter((i) => i.severity === "warning");
  const counts = (batch.rowCounts ?? {}) as Record<string, number>;
  const total = TOTAL[template.key];
  const isRentRoll = template.key === "rent_roll";
  const label = (k: string) => template.fields.find((f) => f.key === k)?.label[L] ?? k;
  const cell = (key: string, value: unknown) => {
    if (value == null || value === "") return key === "vatPct" ? <span className="muted">{L === "ro" ? "implicit" : "default"}</span> : "–";
    if (key === "line") return LINES[String(value)] ?? String(value);
    if (typeof value === "number") return num(value, L, Number.isInteger(value) ? 0 : 2);
    if (typeof value === "boolean") return value ? "✓" : "–";
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return date(value, L);
    return String(value);
  };
  const resultLink =
    isRentRoll && property
      ? { href: `/properties/${property.id}`, text: property.name }
      : template.key === "loans" || template.key === "loan_schedule"
        ? { href: "/debt", text: L === "ro" ? "Credite" : "Loans" }
        : template.key === "sales_inventory"
          ? { href: "/development", text: L === "ro" ? "Dezvoltare" : "Development" }
        : template.key === "property_risk" || template.key === "tenant_grades"
          ? { href: "/risk", text: L === "ro" ? "Riscuri" : "Risks" }
        : template.key === "bank_statement" && state.bankAccountId
          ? { href: `/bank/${state.bankAccountId}`, text: L === "ro" ? "Potrivește încasările cu chiriile" : "Match receipts to rent" }
          : { href: "/", text: t("nav.overview") };

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/import">{t("import.title")}</Link> /</div>
          <h1>
            {batch.fileName}{" "}
            <span className="muted" style={{ fontWeight: 500, fontSize: 13 }}>
              {template.label[L]}
              {property ? ` → ${property.name}` : ""}
            </span>
          </h1>
        </div>
      </div>

      {done && (
        <div className="notice ok" role="status">
          {t("import.done")}: {counts.created ?? 0} {L === "ro" ? "noi" : "new"}, {counts.updated ?? 0} {L === "ro" ? "actualizate" : "updated"}, {counts.unchanged ?? 0} {L === "ro" ? "neschimbate" : "unchanged"}
          {Object.entries(EXTRAS).filter(([k]) => (counts[k] ?? 0) > 0).map(([k, l]) => `; ${counts[k]} ${l[L]}`).join("")}.
          {(counts.failed ?? 0) > 0 && (L === "ro" ? ` ${counts.failed} rânduri nu au putut fi aplicate (vezi raportul de erori).` : ` ${counts.failed} rows could not be applied (see the error report).`)}{" "}
          {isRentRoll && property && <>{L === "ro" ? "Urmează:" : "Next:"} <Link className="link" href={`/properties/${property.id}/edit`}>{L === "ro" ? "adaugă valoarea clădirii și chiria de piață" : "add the building's value and market rent"}</Link>, {L === "ro" ? "apoi" : "then"}{" "}</>}
          <Link className="link" href={resultLink.href}>{resultLink.text}</Link>
        </div>
      )}

      <form action={saveMappingAction}>
        <input type="hidden" name="batchId" value={id} />
        <h2>{t("import.mapping")}</h2>
        <section className="card">
          <div className="form-grid">
            {template.fields.map((f) => (
              <label className="field" key={f.key}>
                <span title={f.hint?.[L]}>
                  {f.label[L]} {f.required && <span className="req">{L === "ro" ? "obligatoriu" : "required"}</span>}
                </span>
                <select name={`map_${f.key}`} defaultValue={state.mapping[f.key] ?? ""} disabled={applied}>
                  <option value="">{t("import.notMapped")}</option>
                  {sheet.headers.map((h, i) => (
                    <option key={`${i}-${h}`} value={i}>{h || `Column ${i + 1}`}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {missing.length > 0 && (
            <div className="notice err">
              {L === "ro" ? "Alege coloanele pentru:" : "Choose the columns for:"} {missing.map(label).join(", ")}.
            </div>
          )}
          {!applied && (() => {
            const used = new Set(Object.values(state.mapping).filter((x) => x !== null && x !== undefined).map(Number));
            const left = sheet.headers.filter((h, i) => h && !used.has(i));
            return left.length > 0 ? <p className="muted small">{L === "ro" ? "Coloane din fișier care nu se importă:" : "Columns in the file that will not be imported:"} {left.join(", ")}.</p> : null;
          })()}
          {!applied && (
            <div className="bar">
              <label className="check">
                <input type="checkbox" name="remember" defaultChecked /> {t("import.saveMapping")}
              </label>
              <button className="btn" type="submit" name="intent" value="validate">{t("import.validate")}</button>
              <button className="btn primary" type="submit" name="intent" value="apply" disabled={missing.length > 0 || v.rows.length === 0}>
                {t("import.apply")} ({v.rows.length})
              </button>
            </div>
          )}
        </section>
      </form>

      <h2>{t("import.validate")}</h2>
      <div className="kpis">
        <div className="kpi"><div className="lab">{t("import.valid")}</div><div className="val pos">{v.rows.length}</div></div>
        <div className="kpi"><div className="lab">{t("import.issues")}</div><div className={`val ${errors.length ? "neg" : ""}`}>{new Set(errors.map((e) => e.rowNo)).size}</div><div className="sub">{warnings.length} {L === "ro" ? "avertismente" : "warnings"}</div></div>
        <div className="kpi"><div className="lab">{t("import.skipped")}</div><div className="val">{v.skipped}</div></div>
        {total && (
          <div className="kpi">
            <div className="lab">{total[L]}</div>
            <div className="val">{num(v.rows.reduce((a, r) => a + Number(r[total.key] ?? 0), 0), L)}</div>
            {isRentRoll && <div className="sub">{num(v.rows.reduce((a, r) => a + Number(r.area ?? 0), 0), L)} {L === "ro" ? "mp" : "sqm"}</div>}
          </div>
        )}
      </div>

      {v.issues.length > 0 && (
        <section className="card" style={{ marginTop: 12 }}>
          <header>
            <h3>{L === "ro" ? `${v.issues.length} ${v.issues.length === 1 ? "problemă" : "probleme"}` : `${v.issues.length} ${v.issues.length === 1 ? "issue" : "issues"}`}</h3>
            <a className="btn sm" href={`/api/import/${id}/errors`}>{t("import.errors")}</a>
          </header>
          <div className="scroll">
            <table className="tbl">
              <thead><tr><th className="num">{L === "ro" ? "Rând" : "Row"}</th><th /><th>{L === "ro" ? "Coloană" : "Column"}</th><th>{L === "ro" ? "Problemă" : "Problem"}</th></tr></thead>
              <tbody>
                {v.issues.slice(0, 50).map((i, n) => (
                  <tr key={`${i.rowNo}-${i.code}-${n}`}>
                    <td className="num">{i.rowNo}</td>
                    <td><span className={`badge ${i.severity === "error" ? "arrears" : "expiring"}`}>{i.severity === "error" ? (L === "ro" ? "eroare" : "error") : L === "ro" ? "avertisment" : "warning"}</span></td>
                    <td className="muted">{i.column ?? "–"}</td>
                    <td>{i.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <h2>{t("import.preview")}</h2>
      <section className="card">
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                <th className="num">{L === "ro" ? "Rând" : "Row"}</th>
                {template.preview.map((c) => <th key={c.key}>{c.label[L]}</th>)}
              </tr>
            </thead>
            <tbody>
              {v.rows.slice(0, 25).map((r) => (
                <tr key={r.rowNo}>
                  <td className="num muted">{r.rowNo}</td>
                  {template.preview.map((c) => (
                    <td key={c.key} className={typeof r[c.key] === "number" ? "num" : undefined}>
                      {isRentRoll && r.vacant && c.key === "tenantName" ? (
                        <span className="badge vacant">{L === "ro" ? "liber" : "vacant"}</span>
                      ) : isRentRoll && c.key === "taxId" && r.naturalPerson ? (
                        <span className="muted">{L === "ro" ? "persoană" : "person"}</span>
                      ) : isRentRoll && c.key === "unitCode" && !r.unitCode ? (
                        <span className="muted">auto</span>
                      ) : (
                        cell(c.key, r[c.key])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {v.rows.length > 25 && <p className="muted small" style={{ margin: "8px 0 0" }}>{L === "ro" ? `și încă ${v.rows.length - 25} rânduri` : `and ${v.rows.length - 25} more rows`}</p>}
      </section>
    </>
  );
}
