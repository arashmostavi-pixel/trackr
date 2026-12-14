import { schema } from "@trackr/db";
import { TEMPLATES } from "@trackr/importer";
import { desc, isNull } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";
import { inOrg, requireCtx } from "@/lib/context";
import { tr, typeLabel } from "@/lib/i18n";
import { uploadAction } from "./actions";

export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const say = (en: string, ro: string) => (ctx.locale === "ro" ? ro : en);
  const STATUS: Record<string, [string, string]> = { applied: ["Applied", "Aplicat"], mapped: ["Columns matched", "Coloane asociate"], uploaded: ["Uploaded", "Încărcat"], validated: ["Checked", "Verificat"], failed: ["Failed", "Eșuat"], cancelled: ["Cancelled", "Anulat"] };
  const L = ctx.locale;
  const sp = await searchParams;
  const error = sp.error;
  const chosen = TEMPLATES.find((x) => x.key === sp.template)?.key ?? "rent_roll";
  const { properties, batches, accounts } = await inOrg(ctx, async (tx) => ({
    accounts: await tx.select({ id: schema.bankAccount.id, name: schema.bankAccount.name, iban: schema.bankAccount.iban }).from(schema.bankAccount).where(isNull(schema.bankAccount.deletedAt)).orderBy(schema.bankAccount.name),
    properties: await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property).where(isNull(schema.property.deletedAt)).orderBy(schema.property.name),
    batches: await tx.select().from(schema.importBatch).orderBy(desc(schema.importBatch.createdAt)).limit(15),
  }));
  const typeName = (key: string) => TEMPLATES.find((x) => x.key === key)?.label[L] ?? key;

  return (
    <>
      <div className="top">
        <h1>{t("import.title")}</h1>
      </div>
      <p className="muted" style={{ maxWidth: 760 }}>{t("import.intro")}</p>
      {typeof error === "string" && <div className="notice err" role="alert">{error}</div>}

      <div className="grid g23 top-aligned">
        <form className="card" action={uploadAction}>
          <label className="field">
            <span>{L === "ro" ? "Ce importezi" : "What are you importing"}</span>
            <select name="template" defaultValue={chosen}>
              {TEMPLATES.map((x) => (
                <option key={x.key} value={x.key}>{x.label[L]}: {x.description[L]}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t("import.file")} (.xlsx, .xls, .csv)</span>
            <input type="file" name="file" accept=".xlsx,.xls,.csv,.txt" required />
          </label>
          <div className="form-grid">
            <label className="field">
              <span>{t("import.property")}</span>
              <select name="propertyId" defaultValue={typeof sp.property === "string" ? sp.property : ""}>
                <option value="">–</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("import.newProperty")} ({t("import.orNew")})</span>
              <input type="text" name="newProperty" maxLength={120} />
            </label>
            <label className="field">
              <span>{t("col.type")}</span>
              <select name="newType" defaultValue="office">
                {schema.propertyType.enumValues.map((x) => (
                  <option key={x} value={x}>{typeLabel(L, x)}</option>
                ))}
              </select>
            </label>
          </div>
          {accounts.length > 0 && (
            <label className="field">
              <span>{L === "ro" ? "Cont bancar, pentru extrase de cont" : "Bank account, for bank statements"}</span>
              <select name="bankAccountId" defaultValue={typeof sp.account === "string" ? sp.account : ""}>
                <option value="">–</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name ?? a.iban} · {a.iban}</option>)}
              </select>
            </label>
          )}
          <p className="muted small" style={{ marginTop: 0 }}>
            {L === "ro"
              ? "Situația chiriilor are nevoie de o proprietate. Celelalte importuri iau proprietatea din coloana Proprietate. Proprietatea aleasă aici se folosește doar dacă fișierul nu are această coloană."
              : "A rent roll needs a property. Other imports take the property from a Property column. Trackr uses the property chosen here only when the file has no such column."}
          </p>
          <button className="btn primary" type="submit">{t("import.upload")}</button>
        </form>

        <section className="card">
          <header>
            <h3>{L === "ro" ? "Șabloane Excel" : "Excel templates"}</h3>
          </header>
          <p className="muted small" style={{ marginTop: 0 }}>
            {L === "ro"
              ? "Fișiere goale cu coloanele recunoscute automat, un rând de exemplu și instrucțiuni. Poți folosi și fișierele tale: coloanele se asociază la import."
              : "Blank files with the columns recognised automatically, an example row and instructions. Your own files work too: you map the columns on import."}
          </p>
          {TEMPLATES.map((x) => (
            <div key={x.key} style={{ padding: "3px 0" }}>
              <a className="link" href={`/api/import/template/${x.key}`}>{x.label[L]}</a>
            </div>
          ))}
        </section>
      </div>

      <h2>{t("import.recent")}</h2>
      <section className="card">
        {batches.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>–</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr><th>{t("import.file")}</th><th>{t("col.type")}</th><th>{t("col.status")}</th><th>{say("Result", "Rezultat")}</th><th /></tr>
            </thead>
            <tbody>
              {batches.map((b) => {
                const c = (b.rowCounts ?? {}) as Record<string, number>;
                return (
                  <tr key={b.id}>
                    <td>{b.fileName}</td>
                    <td className="muted">{typeName(b.entityType)}</td>
                    <td><span className={`badge ${b.status === "applied" ? "good" : b.status === "failed" ? "bad" : ""}`}>{STATUS[b.status] ? say(...STATUS[b.status]!) : b.status}</span></td>
                    <td className="muted">
                      {b.status === "applied" ? say(`${c.created ?? 0} new, ${c.updated ?? 0} updated, ${c.unchanged ?? 0} unchanged, ${c.issues ?? 0} issues`, `${c.created ?? 0} noi, ${c.updated ?? 0} actualizate, ${c.unchanged ?? 0} neschimbate, ${c.issues ?? 0} probleme`) : say(`${c.rows ?? 0} rows`, `${c.rows ?? 0} rânduri`)}
                    </td>
                    <td className="num"><Link className="link" href={`/import/${b.id}`}>{t("insights.view")}</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
