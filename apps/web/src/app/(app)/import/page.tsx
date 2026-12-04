import { schema } from "@trackr/db";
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
  const error = (await searchParams).error;
  const { properties, batches } = await inOrg(ctx, async (tx) => ({
    properties: await tx.select({ id: schema.property.id, name: schema.property.name }).from(schema.property).where(isNull(schema.property.deletedAt)).orderBy(schema.property.name),
    batches: await tx.select().from(schema.importBatch).orderBy(desc(schema.importBatch.createdAt)).limit(15),
  }));
  return (
    <>
      <div className="top">
        <h1>{t("import.title")}</h1>
      </div>
      <p className="muted" style={{ maxWidth: 720 }}>{t("import.intro")}</p>
      {typeof error === "string" && <div className="notice err" role="alert">{error}</div>}
      <form className="card" action={uploadAction} style={{ maxWidth: 720 }}>
        <label className="field">
          <span>{t("import.file")} (.xlsx, .xls, .csv)</span>
          <input type="file" name="file" accept=".xlsx,.xls,.csv,.txt" required />
        </label>
        <div className="form-grid">
          <label className="field">
            <span>{t("import.property")}</span>
            <select name="propertyId" defaultValue="">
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
              {schema.propertyType.enumValues.filter((x) => x !== "land" && x !== "development").map((x) => (
                <option key={x} value={x}>{typeLabel(ctx.locale, x)}</option>
              ))}
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit">{t("import.upload")}</button>
      </form>

      <h2>{t("import.recent")}</h2>
      <section className="card">
        {batches.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>–</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr><th>{t("import.file")}</th><th>{t("col.status")}</th><th>Result</th><th /></tr>
            </thead>
            <tbody>
              {batches.map((b) => {
                const c = (b.rowCounts ?? {}) as Record<string, number>;
                return (
                  <tr key={b.id}>
                    <td>{b.fileName}</td>
                    <td><span className="badge">{b.status}</span></td>
                    <td className="muted">
                      {b.status === "applied" ? `${c.created ?? 0} new · ${c.updated ?? 0} updated · ${c.unchanged ?? 0} unchanged · ${c.issues ?? 0} issues` : `${c.rows ?? 0} rows`}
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
