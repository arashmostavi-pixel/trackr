import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { requireCtx } from "@/lib/context";
import { entity, fieldsOf } from "@/lib/entities";
import { getRow, parentOptions } from "@/lib/entity-data";
import { tr } from "@/lib/i18n";
import { deleteEntityAction, saveEntityAction } from "../../actions";

export default async function EntityForm({ params, searchParams }: { params: Promise<{ entity: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const p = await params;
  const def = entity(p.entity);
  if (!def) notFound();
  const isNew = p.id === "new";
  if (!isNew && !/^[0-9a-f-]{36}$/i.test(p.id)) notFound();
  const [row, parents] = await Promise.all([isNew ? null : getRow(ctx, def, p.id), parentOptions(ctx, def)]);
  if (!isNew && !row) notFound();
  const error = (await searchParams).error;
  const fields = fieldsOf(def);
  const val = (name: string) => (row?.[name] == null ? "" : String(row[name]));

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/data">{t("data.title")}</Link> / <Link href={`/data/${def.key}`}>{def.label}</Link> /</div>
          <h1>{isNew ? t("action.new") : t("action.edit")}</h1>
        </div>
        {!isNew && def.key === "tenant" && <Link className="btn" href={`/tenants/${p.id}`}>{ctx.locale === "ro" ? "Pagina chiriașului" : "Tenant page"}</Link>}
        {!isNew && row && (def.key === "contact" || def.key === "tenant_note" || def.key === "tenant_message" || def.key === "payment") && row.tenantId ? <Link className="btn" href={`/tenants/${String(row.tenantId)}`}>{ctx.locale === "ro" ? "Pagina chiriașului" : "Tenant page"}</Link> : null}
      </div>
      {typeof error === "string" && <div className="notice err" role="alert">{error}</div>}
      <form className="card" action={saveEntityAction} style={{ marginTop: 12 }}>
        <input type="hidden" name="_entity" value={def.key} />
        {!isNew && <input type="hidden" name="_id" value={p.id} />}
        <div className="form-grid">
          {fields.map((f) => (
            <label className="field" key={f.name}>
              <span>{f.label} {f.required && <span className="req">{ctx.locale === "ro" ? "obligatoriu" : "required"}</span>}</span>
              {f.kind === "parent" ? (
                <select name={f.name} defaultValue={val(f.name)} required={f.required}>
                  <option value="">–</option>
                  {(parents[f.parent!] ?? []).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
                </select>
              ) : f.kind === "enum" ? (
                <select name={f.name} defaultValue={val(f.name)} required={f.required}>
                  {!f.required && <option value="">–</option>}
                  {f.options!.map((o) => <option key={o} value={o}>{o.replace(/_/g, " ")}</option>)}
                </select>
              ) : f.kind === "boolean" ? (
                <input type="checkbox" name={f.name} defaultChecked={row ? !!row[f.name] : true} style={{ justifySelf: "start" }} />
              ) : (
                <input
                  type={f.kind === "date" ? "date" : f.kind === "number" || f.kind === "integer" ? "number" : "text"}
                  step={f.kind === "number" ? "any" : undefined}
                  name={f.name}
                  defaultValue={val(f.name)}
                  required={f.required}
                />
              )}
            </label>
          ))}
        </div>
        <div className="bar">
          <button className="btn primary" type="submit">{t("action.save")}</button>
          <Link className="btn" href={`/data/${def.key}`}>{t("action.cancel")}</Link>
        </div>
      </form>
      {!isNew && (
        <form action={deleteEntityAction} style={{ marginTop: 12 }}>
          <input type="hidden" name="_entity" value={def.key} />
          <input type="hidden" name="_id" value={p.id} />
          <ConfirmButton label={t("action.delete")} message="Delete this record? It is hidden from every view; the audit log keeps the history." className="btn danger" />
        </form>
      )}
    </>
  );
}
