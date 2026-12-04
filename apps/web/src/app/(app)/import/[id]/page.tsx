import { FIELDS, missingRequired, validateRows } from "@trackr/importer";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireCtx } from "@/lib/context";
import { date, num } from "@/lib/format";
import { tr } from "@/lib/i18n";
import { loadBatch } from "@/lib/import-batch";
import { saveMappingAction } from "../actions";

export default async function ImportBatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const loaded = await loadBatch(ctx, id);
  if (!loaded) notFound();
  const { batch, sheet, state, property } = loaded;
  const done = (await searchParams).done === "1";
  const applied = batch.status === "applied";
  const missing = missingRequired(state.mapping);
  const v = validateRows(sheet, state.mapping, { defaultCurrency: ctx.currency });
  const errors = v.issues.filter((i) => i.severity === "error");
  const warnings = v.issues.filter((i) => i.severity === "warning");
  const counts = (batch.rowCounts ?? {}) as Record<string, number>;

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/import">{t("import.title")}</Link> /</div>
          <h1>{batch.fileName} <span className="muted" style={{ fontWeight: 500, fontSize: 13 }}>→ {property?.name}</span></h1>
        </div>
      </div>

      {done && (
        <div className="notice ok" role="status">
          {t("import.done")}: {counts.created ?? 0} new, {counts.updated ?? 0} updated, {counts.unchanged ?? 0} unchanged; {counts.tenantsCreated ?? 0} tenants and {counts.unitsCreated ?? 0} units created.
          {(counts.vacantUnits ?? 0) > 0 && ` ${counts.vacantUnits} vacant units.`}
          {(counts.failed ?? 0) > 0 && ` ${counts.failed} rows could not be applied (see the error report).`}{" "}
          {property && <Link className="link" href={`/properties/${property.id}`}>{property.name} →</Link>}
        </div>
      )}

      <form action={saveMappingAction}>
        <input type="hidden" name="batchId" value={id} />
        <h2>{t("import.mapping")}</h2>
        <section className="card">
          <div className="form-grid">
            {FIELDS.map((f) => (
              <label className="field" key={f.key}>
                <span>
                  {f.label[ctx.locale]} {f.required && <b className="neg">*</b>}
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
              Map these fields before applying: {missing.map((k) => FIELDS.find((f) => f.key === k)!.label[ctx.locale]).join(", ")}.
            </div>
          )}
          {!applied && (
            <div className="bar">
              <label style={{ display: "flex", gap: 6, alignItems: "center", color: "var(--ink)" }}>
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
        <div className="kpi"><div className="lab">{t("import.issues")}</div><div className={`val ${errors.length ? "neg" : ""}`}>{new Set(errors.map((e) => e.rowNo)).size}</div><div className="sub">{warnings.length} warnings</div></div>
        <div className="kpi"><div className="lab">{t("import.skipped")}</div><div className="val">{v.skipped}</div></div>
        <div className="kpi"><div className="lab">{t("col.rentMonth")}</div><div className="val">{num(v.rows.reduce((a, r) => a + r.rent, 0), ctx.locale)}</div><div className="sub">{num(v.rows.reduce((a, r) => a + r.area, 0), ctx.locale)} mp</div></div>
      </div>

      {v.issues.length > 0 && (
        <section className="card" style={{ marginTop: 12 }}>
          <header>
            <h3>{v.issues.length} issues</h3>
            <a className="btn sm" href={`/api/import/${id}/errors`}>{t("import.errors")}</a>
          </header>
          <div className="scroll">
            <table className="tbl">
              <thead><tr><th className="num">Row</th><th /><th>Column</th><th>Problem</th></tr></thead>
              <tbody>
                {v.issues.slice(0, 50).map((i, n) => (
                  <tr key={`${i.rowNo}-${i.code}-${n}`}>
                    <td className="num">{i.rowNo}</td>
                    <td><span className={`badge ${i.severity === "error" ? "arrears" : "expiring"}`}>{i.severity}</span></td>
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
                <th className="num">Row</th><th>{t("col.tenant")}</th><th>CUI</th><th>{t("col.unit")}</th><th className="num">{t("col.area")}</th>
                <th className="num">{t("col.rentMonth")}</th><th className="num">{t("label.serviceCharge")}</th><th>Start</th><th>{t("col.leaseEnd")}</th>
              </tr>
            </thead>
            <tbody>
              {v.rows.slice(0, 25).map((r) => (
                <tr key={r.rowNo}>
                  <td className="num muted">{r.rowNo}</td>
                  <td>{r.vacant ? <span className="badge vacant">vacant</span> : r.tenantName}</td>
                  <td className="muted">{r.taxId ?? (r.naturalPerson ? "(person)" : "–")}</td>
                  <td className="muted">{r.unitCode ?? "auto"}</td>
                  <td className="num">{num(r.area, ctx.locale, 1)}</td>
                  <td className="num">{num(r.rent, ctx.locale, 2)} {r.currency}</td>
                  <td className="num">{num(r.serviceCharge, ctx.locale, 2)}</td>
                  <td>{date(r.start, ctx.locale)}</td>
                  <td>{r.vacant ? "–" : date(r.end, ctx.locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {v.rows.length > 25 && <p className="muted small" style={{ margin: "8px 0 0" }}>+ {v.rows.length - 25} more rows</p>}
      </section>
    </>
  );
}
