import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireCtx } from "@/lib/context";
import { entity, fieldsOf } from "@/lib/entities";
import { DATA_PAGE, listRows, parentOptions } from "@/lib/entity-data";
import { entityLabel, fieldLabel, groupLabel, HIDDEN, valueLabel } from "@/lib/entity-labels";
import { date, num } from "@/lib/format";
import { sayer, tr } from "@/lib/i18n";
import { Pager } from "@/components/pager";
import { leaseNumber } from "@/lib/leasing";

export default async function EntityList({ params, searchParams }: { params: Promise<{ entity: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const def = entity((await params).entity);
  if (!def) notFound();
  const sp = await searchParams;
  const L = ctx.locale;
  const say = sayer(L);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const page = Math.max(1, Math.min(10_000, Number(sp.page) || 1));
  const fields = fieldsOf(def).filter((f) => !HIDDEN.has(f.name)).slice(0, 8);
  const [{ rows, total }, parents] = await Promise.all([listRows(ctx, def, { page, q }), parentOptions(ctx, def)]);
  const show = (f: (typeof fields)[number], v: unknown) => {
    if (v == null || v === "") return "–";
    if (f.kind === "parent") return title(f.parent!, v);
    if (f.kind === "boolean") return v ? say("Yes", "Da") : say("No", "Nu");
    if (f.kind === "date") return date(String(v), L);
    if (f.kind === "number") return num(Number(v), L, 2);
    if (f.kind === "enum") return valueLabel(String(v), L);
    if (f.name === "reference") return leaseNumber(String(v)) ?? "–";
    return String(v);
  };
  const title = (parent: string, id: unknown) => parents[parent]?.find((p) => p.id === id)?.title ?? (id ? String(id).slice(0, 8) : "–");
  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/data">{say("All records", "Toate înregistrările")}</Link> / {groupLabel(def.group, L)} /</div>
          <h1>{entityLabel(def, L)}</h1>
        </div>
        <div className="grow" />
        <form className="bar" role="search"><input type="text" name="q" defaultValue={q} placeholder={say("Search these records", "Caută în aceste înregistrări")} aria-label={say("Search these records", "Caută în aceste înregistrări")} /></form>
        <Link className="btn primary" href={`/data/${def.key}/new`}>{t("action.new")}</Link>
      </div>
      {(sp.saved === "1" || sp.deleted === "1") && <div className="notice ok" role="status">{sp.deleted === "1" ? say("Record deleted.", "Înregistrare ștearsă.") : say("Record saved.", "Înregistrare salvată.")}</div>}
      <section className="card" style={{ marginTop: 12 }}>
        <div className="scroll">
          <table className="tbl">
            <thead>
              <tr>
                {fields.map((f) => <th key={f.name} className={f.kind === "number" || f.kind === "integer" ? "num" : undefined}>{fieldLabel(f, L)}</th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {fields.map((f) => {
                    const text = show(f, r[f.name]);
                    return <td key={f.name} className={f.kind === "number" || f.kind === "integer" ? "num" : undefined}>{text.length > 60 ? `${text.slice(0, 57)}…` : text}</td>;
                  })}
                  <td className="num"><Link className="link" href={`/data/${def.key}/${r.id}`}>{t("action.edit")}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p className="muted" style={{ margin: 0 }}>{q ? say("Nothing matches that search.", "Nimic nu se potrivește.") : say("No records yet.", "Nicio înregistrare încă.")}</p>}
      </section>
      {total > DATA_PAGE && <Pager page={page} pages={Math.ceil(total / DATA_PAGE)} href={(p) => `/data/${def.key}?${new URLSearchParams({ ...(q ? { q } : {}), page: String(p) })}`} locale={L} />}
    </>
  );
}
