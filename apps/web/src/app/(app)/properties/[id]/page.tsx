import { schema } from "@trackr/db";
import { computeDashboard, computeKpis, dataChecks, placeOf, riskMatrix } from "@trackr/domain";
import { and, desc, eq, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmButton } from "@/components/client-bits";
import { PeriodBar } from "@/components/period-bar";
import { PhotoInput } from "@/components/photo-input";
import { PropertyMap } from "@/components/property-map";
import { PropertyView } from "@/components/property-view";
import { AddUnit, UnitTools } from "@/components/unit-tools";
import { inOrg, readPeriod, requireCtx } from "@/lib/context";
import { getDashboard, getDataset, getRuleConfigs } from "@/lib/data";
import { loadTodo } from "@/lib/todo";
import { briefing } from "@/lib/story";
import { Briefing, DataChecks, TodoList } from "@/components/brief";
import { date, money, num, pct } from "@/lib/format";
import { ACCEPT, listFiles, PHOTO_ACCEPT, sizeLabel } from "@/lib/files";
import { sayer, tr, typeLabel } from "@/lib/i18n";
import { mapLabels } from "@/lib/map-points";
import { mapStyleUrl } from "@/lib/places";
import { deleteFileAction } from "../../debt/actions";
import { setCoverPhotoAction, uploadPropertyFileAction } from "../actions";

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
  const propertyChecks = dataChecks(ds).filter((c) => c.propertyId === id);
  const operatingProperty = property.type !== "land" && property.type !== "development";
  const scope = new Set([id]);
  const pdash = operatingProperty ? computeDashboard(ds, scope) : null;
  const pprev = operatingProperty && prevDs ? computeDashboard(prevDs, scope) : null;
  const { groups: allGroups } = operatingProperty ? await loadTodo(ctx, ds, dash, await getRuleConfigs(ctx.orgId, ctx.userId)) : { groups: [] };
  const groups = allGroups.filter((g) => g.propertyId === id);
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);

  const say = sayer(ctx.locale);
  const extra = await inOrg(ctx, async (tx) => {
    const [row] = await tx.select().from(schema.property).where(and(eq(schema.property.id, id), isNull(schema.property.deletedAt)));
    if (!row) return null;
    const [entity] = row.legalEntityId ? await tx.select({ name: schema.legalEntity.name }).from(schema.legalEntity).where(eq(schema.legalEntity.id, row.legalEntityId)) : [];
    const values = await tx.select().from(schema.valuation).where(and(eq(schema.valuation.propertyId, id), isNull(schema.valuation.deletedAt))).orderBy(desc(schema.valuation.valuationDate));
    const files = await listFiles(tx, "property", id);
    return { row, entity: entity?.name ?? null, values, files };
  });
  if (!extra) notFound();
  const { row, values } = extra;
  const photos = extra.files.filter((f) => f.kind === "photo");
  const docs = extra.files.filter((f) => f.kind !== "photo");
  const cover = photos.find((f) => f.id === row.coverPhotoId) ?? photos[0] ?? null;
  const spot = placeOf(row);
  const k = computeKpis(ds, new Set([id]));
  const rental = property.type !== "development" && property.type !== "land";
  const riskRow = riskMatrix(ds, dash).find((r) => r.id === id);
  const state = !riskRow ? null : riskRow.bad > 0 ? "bad" : riskRow.warn > 0 ? "warn" : "good";
  const stateLabel = { good: say("In line", "În linie"), warn: say("Worth a review", "De revăzut"), bad: say("Over a lender's line", "Peste limita creditorului") };
  const facts: [string, React.ReactNode][] = [
    [say("Address", "Adresă"), [row.address, row.city].filter(Boolean).join(", ") || "–"],
    [say("Type", "Tip"), typeLabel(ctx.locale, row.type)],
    ...(rental ? [[say("Lettable area", "Suprafață închiriabilă"), `${num(k.lettableGla, ctx.locale)} ${say("sqm", "mp")}`] as [string, React.ReactNode], [say("Units", "Spații"), `${num(k.units, ctx.locale)}${k.vacantUnits ? ` · ${num(k.vacantUnits, ctx.locale)} ${say("empty", "libere")}` : ""}`] as [string, React.ReactNode]] : []),
    ...(row.landAreaSqm ? [[say("Land", "Teren"), `${num(Number(row.landAreaSqm), ctx.locale)} ${say("sqm", "mp")}`] as [string, React.ReactNode]] : []),
    ...(row.yearBuilt ? [[say("Built", "Construit"), String(row.yearBuilt)] as [string, React.ReactNode]] : []),
    ...(row.acquisitionDate ? [[say("Bought", "Cumpărat"), date(row.acquisitionDate, ctx.locale)] as [string, React.ReactNode]] : []),
    ...(extra.entity ? [[say("Owned by", "Deținut de"), extra.entity] as [string, React.ReactNode]] : []),
    ...(k.gav != null && rental && k.lettableGla > 0 ? [[say("Value per sqm", "Valoare pe mp"), money(k.gav / k.lettableGla, dash.currency, ctx.locale, { compact: false })] as [string, React.ReactNode]] : []),
  ];
  const sections: [string, string][] = [
    ["#figures", say("Figures", "Cifre")],
    ...(rental ? [["#plan", say("Units", "Spații")] as [string, string], ["#income", say("Income and costs", "Venituri și costuri")] as [string, string]] : []),
    ["#value", say("Value", "Valoare")],
    ["#files", say("Photos and documents", "Poze și documente")],
  ];
  const back = `/properties/${id}`;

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
            {state && <span className={`badge ${state}`}>{stateLabel[state]}</span>}
            {ctx.canWrite && <Link className="btn sm noprint" href={`/properties/${id}/edit`}>{say("Edit property", "Editează")}</Link>}
            {ctx.canWrite && rental && <Link className="btn sm noprint" href={`/properties/${id}?add=1#add-unit`}>{say("Add a unit", "Adaugă spațiu")}</Link>}
          </div>
        </div>
        <div className="grow" />
        <PeriodBar period={period} locale={ctx.locale} action={`/properties/${id}`} excelHref={`/api/export/portfolio?${qs}&property=${id}`} org={ctx.orgName} />
      </div>
      {typeof sp.error === "string" && <div className="notice err" role="alert">{sp.error}</div>}
      {sp.saved && (
        <div className="notice ok" role="status">
          {{ added: sayer(ctx.locale)("Unit added. It is empty: let it below.", "Spațiu adăugat. Este liber: închiriază-l mai jos."), split: sayer(ctx.locale)("Unit split. This is the new empty part: let it below.", "Spațiu împărțit. Aceasta este partea nouă, liberă: închiriaz-o mai jos."), let: sayer(ctx.locale)("Unit let. Rent is expected from the start date.", "Spațiu închiriat. Chiria se așteaptă de la data de început."), removed: sayer(ctx.locale)("Unit removed.", "Spațiu eliminat."), lease: sayer(ctx.locale)("Lease changed.", "Contract modificat."), photo: say("Photo added.", "Poză adăugată."), file: say("File added.", "Fișier adăugat."), cover: say("Cover photo changed.", "Coperta a fost schimbată.") }[str(sp.saved) ?? ""] ?? sayer(ctx.locale)("Saved.", "Salvat.")}
        </div>
      )}
      {sp.moved && <div className="notice ok" role="status">{sayer(ctx.locale)("The unit moved from the sales list to this rental property.", "Unitatea a trecut din lista de vânzare în această proprietate de închiriat.")}</div>}
      {dev && <div className="notice"><Link className="link" href={`/development/${dev.project.id}`}>{sayer(ctx.locale)("Open the sales list of this development", "Deschide lista de vânzare a proiectului")}</Link></div>}
      <div className="print-only muted">
        {ctx.orgName} · {t("period.asOf")} {date(period.asOf, ctx.locale)}
      </div>

      <section className="hero" aria-label={say("Overview", "Prezentare")}>
        <figure className="hero-photo">
          {cover ? (
            <a href={`/api/files/${cover.id}`} target="_blank" rel="noopener"><img src={`/api/files/${cover.id}`} alt={say(`Photo of ${property.name}`, `Poză cu ${property.name}`)} /></a>
          ) : (
            <div className="hero-empty">
              <span>{say("No photo yet", "Nicio poză încă")}</span>
              {ctx.canWrite && <a className="btn sm noprint" href="#files">{say("Add a photo", "Adaugă o poză")}</a>}
            </div>
          )}
        </figure>
        <div className="hero-facts">
          <dl className="facts">
            {facts.map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </div>
        <div className="hero-map">
          {spot ? (
            <>
              <PropertyMap
                height={230} streets={mapStyleUrl()} labels={mapLabels(ctx.locale)}
                points={[{ id, name: property.name, lat: spot.lat, lng: spot.lng, approximate: spot.approximate, state: state ?? "none", lines: [[row.address, row.city].filter(Boolean).join(", ")].filter(Boolean) }]}
              />
              {spot.approximate && <p className="muted small" style={{ margin: "6px 0 0" }}>{say("Pin at the city centre.", "Reper în centrul orașului.")} {ctx.canWrite && <Link className="link noprint" href={`/properties/${id}/edit#location`}>{say("Set the exact place", "Stabilește locul exact")}</Link>}</p>}
            </>
          ) : (
            <div className="hero-empty">
              <span>{say("Not on the map yet", "Încă nu este pe hartă")}</span>
              {ctx.canWrite && <Link className="btn sm noprint" href={`/properties/${id}/edit#location`}>{say("Set the place", "Stabilește locul")}</Link>}
            </div>
          )}
        </div>
      </section>
      {pdash && pdash.portfolio.contractedRent > 0 && (
        <div className="overview-top prop-brief">
          <Briefing title={say("Briefing", "Pe scurt")} when={`${say("As of", "La data de")} ${date(period.asOf, ctx.locale)}`} sentences={briefing(pdash, pprev, groups, ctx.locale, "property")} />
          <TodoList groups={groups.slice(0, 4)} total={groups.length} locale={ctx.locale} currency={dash.currency} propertyName={new Map()} href={`/insights?property=${id}`} />
        </div>
      )}
      {ctx.canWrite && propertyChecks.length > 0 && (
        <div className="prop-checks noprint">
          <DataChecks checks={propertyChecks} clean={0} total={1} locale={ctx.locale} propertyName={new Map()} title={say(`${propertyChecks.length} gap${propertyChecks.length > 1 ? "s" : ""} in the data behind these figures`, `${propertyChecks.length} ${propertyChecks.length > 1 ? "lipsuri" : "lipsă"} în datele din spatele acestor cifre`)} />
        </div>
      )}
      <nav className="tabs noprint" aria-label={say("Sections of this page", "Secțiunile paginii")}>
        {sections.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
      </nav>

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
        unitTools={str(sp.unit) && /^[0-9a-f-]{36}$/i.test(str(sp.unit)!) ? <UnitTools ctx={ctx} propertyId={id} unitId={str(sp.unit)!} open={Boolean(sp.error || sp.saved || sp.edit)} /> : null}
      />
      <AddUnit ctx={ctx} propertyId={id} open={Boolean(sp.add) || (Boolean(sp.error) && !sp.unit)} />

      <h2 id="value">{say("Value history", "Istoricul valorii")}</h2>
      <section className="card">
        {values.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>{say("No value recorded yet.", "Nicio valoare înregistrată încă.")} {ctx.canWrite && <Link className="link" href={`/properties/${id}/edit`}>{say("Add one", "Adaugă una")}</Link>}</p>
        ) : (
          <div className="scroll">
            <table className="tbl">
              <thead><tr><th>{say("Date", "Data")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("Change", "Schimbare")}</th><th>{say("Source", "Sursa")}</th></tr></thead>
              <tbody>
                {values.map((v, i) => {
                  const older = values[i + 1];
                  const ch = older && older.currency === v.currency && Number(older.value) > 0 ? Number(v.value) / Number(older.value) - 1 : null;
                  return (
                    <tr key={v.id}>
                      <td>{date(v.valuationDate, ctx.locale)}</td>
                      <td className="num">{money(Number(v.value), v.currency, ctx.locale, { compact: false })}</td>
                      <td className={`num ${ch != null && ch < 0 ? "neg" : ""}`}>{ch == null ? "–" : `${ch > 0 ? "+" : ""}${num(ch * 100, ctx.locale, 1)}%`}</td>
                      <td>{{ external: say("Independent valuer", "Evaluator independent"), internal: say("Own estimate", "Estimare proprie"), acquisition: say("Purchase", "Achiziție") }[v.kind]}{v.valuer ? `, ${v.valuer}` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {row.acquisitionCost && <p className="muted small" style={{ margin: "8px 0 0" }}>{say("Purchase price", "Preț de achiziție")}: {money(Number(row.acquisitionCost), row.acquisitionCurrency ?? dash.currency, ctx.locale, { compact: false })}{row.acquisitionDate ? `, ${date(row.acquisitionDate, ctx.locale)}` : ""}</p>}
      </section>

      <h2 id="files">{say("Photos and documents", "Poze și documente")}</h2>
      <section className="card">
        <h3 style={{ marginTop: 0 }}>{say("Photos", "Poze")}</h3>
        {photos.length === 0 ? (
          <p className="muted" style={{ marginTop: 0 }}>{say("No photos yet. The first one becomes the cover at the top of this page.", "Nicio poză încă. Prima devine coperta din capul paginii.")}</p>
        ) : (
          <div className="gallery">
            {photos.map((f) => (
              <figure key={f.id}>
                <a href={`/api/files/${f.id}`} target="_blank" rel="noopener"><img src={`/api/files/${f.id}`} alt={f.note ?? f.fileName} loading="lazy" /></a>
                <figcaption>
                  {f.id === cover?.id ? <span className="badge info">{say("Cover", "Copertă")}</span> : ctx.canWrite && <form action={setCoverPhotoAction}><input type="hidden" name="id" value={id} /><input type="hidden" name="photoId" value={f.id} /><button className="btn sm" type="submit">{say("Make cover", "Fă copertă")}</button></form>}
                  {ctx.canWrite && <form action={deleteFileAction}><input type="hidden" name="fileId" value={f.id} /><input type="hidden" name="back" value={`${back}#files`} /><ConfirmButton label={say("Delete", "Șterge")} message={say("Delete this photo?", "Ștergi poza?")} /></form>}
                </figcaption>
              </figure>
            ))}
          </div>
        )}
        {ctx.canWrite && (
          <form action={uploadPropertyFileAction} className="drop noprint" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="kind" value="photo" />
            <PhotoInput accept={PHOTO_ACCEPT} label={say("Photo", "Poză")} busy={say("Preparing the photo…", "Se pregătește poza…")} />
            <button className="btn primary" type="submit">{say("Add photo", "Adaugă poza")}</button>
            <span className="muted small">{say("JPG, PNG or WebP, up to 10 MB. The camera's hidden position and device notes are removed.", "JPG, PNG sau WebP, până la 10 MB. Notele ascunse ale camerei (poziție, dispozitiv) sunt eliminate.")}</span>
          </form>
        )}

        <h3>{say("Documents", "Documente")}</h3>
        {docs.length === 0 && <p className="muted" style={{ marginTop: 0 }}>{say("Keep the deed, the energy certificate, the insurance policy and other papers here.", "Păstrează aici actul de proprietate, certificatul energetic, polița de asigurare și alte acte.")}</p>}
        <div className="files">
          {docs.map((f) => (
            <div key={f.id} className="file">
              <span className="ic">{f.fileName.split(".").pop()?.toUpperCase().slice(0, 4)}</span>
              <div style={{ minWidth: 0 }}>
                <a className="link" href={`/api/files/${f.id}`} target="_blank" rel="noopener">{f.fileName}</a>
                <div className="muted small">{sizeLabel(f.sizeBytes)}, {date(f.createdAt.toISOString(), ctx.locale)}{f.note ? `, ${f.note}` : ""}</div>
              </div>
              <div className="bar">
                <a className="btn sm" href={`/api/files/${f.id}`} download>{say("Download", "Descarcă")}</a>
                {ctx.canWrite && <form action={deleteFileAction}><input type="hidden" name="fileId" value={f.id} /><input type="hidden" name="back" value={`${back}#files`} /><ConfirmButton label={say("Delete", "Șterge")} message={say("Delete this file?", "Ștergi fișierul?")} /></form>}
              </div>
            </div>
          ))}
        </div>
        {ctx.canWrite && (
          <form action={uploadPropertyFileAction} className="drop noprint" style={{ marginTop: 10 }}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="kind" value="other" />
            <input type="file" name="file" accept={ACCEPT} required aria-label={say("File", "Fișier")} />
            <input type="text" name="note" placeholder={say("What it is (optional)", "Ce este (opțional)")} />
            <button className="btn primary" type="submit">{say("Upload", "Încarcă")}</button>
            <span className="muted small">{say("PDF, Word, Excel or a scan, up to 15 MB", "PDF, Word, Excel sau scanare, până la 15 MB")}</span>
          </form>
        )}
      </section>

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
