import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireCtx } from "@/lib/context";
import { entity, fieldsOf } from "@/lib/entities";
import { listRows, parentOptions } from "@/lib/entity-data";
import { tr } from "@/lib/i18n";

export default async function EntityList({ params, searchParams }: { params: Promise<{ entity: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const def = entity((await params).entity);
  if (!def) notFound();
  const sp = await searchParams;
  const fields = fieldsOf(def).slice(0, 8);
  const [rows, parents] = await Promise.all([listRows(ctx, def), parentOptions(ctx, def)]);
  const title = (parent: string, id: unknown) => parents[parent]?.find((p) => p.id === id)?.title ?? (id ? String(id).slice(0, 8) : "–");
  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/data">{t("data.title")}</Link> / {def.group} /</div>
          <h1>{def.label}</h1>
        </div>
        <div className="grow" />
        <Link className="btn primary" href={`/data/${def.key}/new`}>{t("action.new")}</Link>
      </div>
      {(sp.saved === "1" || sp.deleted === "1") && <div className="notice ok" role="status">✓</div>}
      <section className="card" style={{ marginTop: 12 }}>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                {fields.map((f) => <th key={f.name} className={f.kind === "number" || f.kind === "integer" ? "num" : undefined}>{f.label}</th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {fields.map((f) => {
                    const v = r[f.name];
                    const text = f.kind === "parent" ? title(f.parent!, v) : f.kind === "boolean" ? (v ? "✓" : "–") : v == null || v === "" ? "–" : String(v);
                    return <td key={f.name} className={f.kind === "number" || f.kind === "integer" ? "num" : undefined}>{text.length > 60 ? `${text.slice(0, 57)}…` : text}</td>;
                  })}
                  <td className="num"><Link className="link" href={`/data/${def.key}/${r.id}`}>{t("action.edit")}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="muted" style={{ margin: 0 }}>–</p>}
        {rows.length === 200 && <p className="muted small">Showing the 200 most recent records.</p>}
      </section>
    </>
  );
}
