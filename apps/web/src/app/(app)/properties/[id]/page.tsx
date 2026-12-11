import { schema } from "@trackr/db";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PeriodBar } from "@/components/period-bar";
import { PropertyView } from "@/components/property-view";
import { AddUnit, UnitTools } from "@/components/unit-tools";
import { inOrg, readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { date, money, num, pct } from "@/lib/format";
import { sayer, tr, typeLabel } from "@/lib/i18n";

export default async function PropertyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const { id } = await params;
  const sp = await searchParams;
  const period = readPeriod(sp);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const [ds, dash, prevDs] = await Promise.all([
    getDataset(ctx.orgId, ctx.userId, period.asOf),
    getDashboard(ctx.orgId, ctx.userId, period.asOf),
    period.compareDate ? getDataset(ctx.orgId, ctx.userId, period.compareDate) : null,
  ]);
  const property = ds.properties.find((p) => p.id === id);
  if (!property) notFound();
  const qs = `asOf=${period.asOf}&compare=${period.compare}`;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);

  const dev =
    property.type === "development"
      ? await inOrg(ctx, async (tx) => {
          const [project] = await tx.select().from(schema.developmentProject).where(eq(schema.developmentProject.propertyId, id));
          if (!project) return null;
          const [stages, lines, sales] = await Promise.all([
            tx.select().from(schema.developmentStage).where(eq(schema.developmentStage.projectId, project.id)).orderBy(schema.developmentStage.plannedStart),
            tx.select().from(schema.developmentBudgetLine).where(eq(schema.developmentBudgetLine.projectId, project.id)),
            tx.select().from(schema.developmentSale).where(eq(schema.developmentSale.projectId, project.id)),
          ]);
          return { project, stages, lines, sales };
        })
      : null;

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs">
            <Link href={`/?${qs}`}>{t("nav.overview")}</Link> / <Link href="/properties">{t("nav.properties")}</Link> /
          </div>
          <h1>{property.name}</h1>
          <div className="bar" style={{ marginTop: 8 }}>
            <span className="muted">{[typeLabel(ctx.locale, property.type), property.city].filter(Boolean).join(", ")}</span>
            {ctx.canWrite && <Link className="btn sm" href={`/properties/${id}/edit`}>{sayer(ctx.locale)("Edit property", "Editează")}</Link>}
            {ctx.canWrite && <Link className="btn sm" href={`/properties/${id}?add=1#add-unit`}>{sayer(ctx.locale)("Add a unit", "Adaugă spațiu")}</Link>}
          </div>
        </div>
        <div className="grow" />
        <PeriodBar period={period} locale={ctx.locale} action={`/properties/${id}`} excelHref={`/api/export/portfolio?${qs}&property=${id}`} org={ctx.orgName} />
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {sp.saved && (
        <div className="notice ok" role="status">
          {{ added: sayer(ctx.locale)("Unit added. It is empty: let it below.", "Spațiu adăugat. Este liber: închiriază-l mai jos."), split: sayer(ctx.locale)("Unit split. This is the new empty part: let it below.", "Spațiu împărțit. Aceasta este partea nouă, liberă: închiriaz-o mai jos."), let: sayer(ctx.locale)("Unit let. Rent is expected from the start date.", "Spațiu închiriat. Chiria se așteaptă de la data de început."), removed: sayer(ctx.locale)("Unit removed.", "Spațiu eliminat."), lease: sayer(ctx.locale)("Lease changed.", "Contract modificat.") }[str(sp.saved) ?? ""] ?? sayer(ctx.locale)("Saved.", "Salvat.")}
        </div>
      )}
      {sp.moved && <div className="notice ok" role="status">{sayer(ctx.locale)("The unit moved from the sales list to this rental property.", "Unitatea a trecut din lista de vânzare în această proprietate de închiriat.")}</div>}
      {dev && <div className="notice"><Link className="link" href={`/development/${dev.project.id}`}>{sayer(ctx.locale)("Open the sales list of this development", "Deschide lista de vânzare a proiectului")}</Link></div>}
      <div className="print-only muted">
        {ctx.orgName} · {t("period.asOf")} {date(period.asOf, ctx.locale)}
      </div>

      <PropertyView
        ds={ds}
        prevDs={prevDs}
        propertyId={id}
        portfolio={dash.portfolio}
        compareLabel={period.compareDate ? `vs ${date(period.compareDate, ctx.locale)}` : ""}
        locale={ctx.locale}
        unitHref={(u) => `/properties/${id}?${qs}&unit=${u}#unit`}
        selectedUnit={str(sp.unit)}
        highlight={{ lease: str(sp.lease), tenant: str(sp.tenant) }}
        unitTools={str(sp.unit) && /^[0-9a-f-]{36}$/i.test(str(sp.unit)!) ? <UnitTools ctx={ctx} propertyId={id} unitId={str(sp.unit)!} open={Boolean(sp.error || sp.saved)} /> : null}
      />
      <AddUnit ctx={ctx} propertyId={id} open={Boolean(sp.add) || (Boolean(sp.error) && !sp.unit)} />

      {dev && (
        <>
          <h2>{dev.project.name}</h2>
          <div className="grid g2">
            <section className="card">
              <header>
                <h3>Stages</h3>
                <span className="sub">{dev.project.status.replace(/_/g, " ")} · {date(dev.project.plannedCompletion, ctx.locale)}</span>
              </header>
              <table className="tbl">
                <thead>
                  <tr><th>Stage</th><th>Planned</th><th>Actual</th><th className="num">Complete</th></tr>
                </thead>
                <tbody>
                  {dev.stages.map((s) => (
                    <tr key={s.id}>
                      <td>{s.name}</td>
                      <td>{date(s.plannedStart, ctx.locale)} → {date(s.plannedEnd, ctx.locale)}</td>
                      <td>{s.actualStart ? `${date(s.actualStart, ctx.locale)} → ${s.actualEnd ? date(s.actualEnd, ctx.locale) : "…"}` : "–"}</td>
                      <td className="num">{pct(Number(s.pctComplete) / 100, ctx.locale, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="card">
              <header><h3>Budget</h3></header>
              <table className="tbl">
                <thead>
                  <tr><th>Category</th><th className="num">Budget</th><th className="num">Committed</th><th className="num">Actual</th><th className="num">Spent</th></tr>
                </thead>
                <tbody>
                  {dev.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.category}</td>
                      <td className="num">{num(Number(l.budget), ctx.locale)}</td>
                      <td className="num">{num(Number(l.committed), ctx.locale)}</td>
                      <td className="num">{num(Number(l.actual), ctx.locale)}</td>
                      <td className="num">{pct(Number(l.budget) ? Number(l.actual) / Number(l.budget) : null, ctx.locale, 0)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>{t("label.total")}</td>
                    <td className="num">{num(dev.lines.reduce((a, l) => a + Number(l.budget), 0), ctx.locale)}</td>
                    <td className="num">{num(dev.lines.reduce((a, l) => a + Number(l.committed), 0), ctx.locale)}</td>
                    <td className="num">{num(dev.lines.reduce((a, l) => a + Number(l.actual), 0), ctx.locale)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </section>
          </div>
          <section className="card" style={{ marginTop: 12 }}>
            <header><h3>Sales</h3></header>
            <table className="tbl">
              <thead>
                <tr><th>Stage</th><th className="num">Units</th><th className="num">List price</th><th className="num">Agreed</th><th className="num">Collected</th></tr>
              </thead>
              <tbody>
                {(["sold", "pre_contract", "reserved", "available"] as const).map((stage) => {
                  const rows = dev.sales.filter((s) => s.stage === stage);
                  const sum = (f: (s: (typeof rows)[number]) => string | null) => rows.reduce((a, s) => a + Number(f(s) ?? 0), 0);
                  return (
                    <tr key={stage}>
                      <td>{stage.replace(/_/g, " ")}</td>
                      <td className="num">{rows.length}</td>
                      <td className="num">{money(sum((s) => s.listPrice), dash.currency, ctx.locale)}</td>
                      <td className="num">{money(sum((s) => s.agreedPrice) || null, dash.currency, ctx.locale)}</td>
                      <td className="num">{money(sum((s) => s.collectedToDate) || null, dash.currency, ctx.locale)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
