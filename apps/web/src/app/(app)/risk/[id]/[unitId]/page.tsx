import { today, unitRisk } from "@trackr/domain";
import Link from "next/link";
import { TenantLink } from "@/components/tenant-link";
import { notFound } from "next/navigation";
import { gradeLabel, Level, seismicLabel, STAGES, StatusBadge } from "@/components/risk-view";
import { StageForm } from "@/components/risk-forms";
import { getRiskSettings } from "@/lib/risk-store";
import { requireCtx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { date, money, num, pct } from "@/lib/format";
import { sayer, sectorLabel } from "@/lib/i18n";

/** One unit: the tenant, the lease events, the security held, the rent against market, late rent and the building's own risks. */
export default async function UnitRiskPage({ params, searchParams }: { params: Promise<{ id: string; unitId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id, unitId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(unitId)) notFound();
  const say = sayer(ctx.locale);
  const L = ctx.locale;
  const cur = ctx.currency;
  const asOf = today();
  const sp = await searchParams;
  const [ds, settings] = await Promise.all([getDataset(ctx.orgId, ctx.userId, asOf), getRiskSettings(ctx)]);
  const property = ds.properties.find((p) => p.id === id);
  const u = unitRisk(ds, unitId, settings);
  if (!property || !u || u.propertyId !== id) notFound();
  const l = u.lease;
  const r = property.risk;
  const a = u.arrears;
  const agingTotal = a.total || 1;
  const trend = u.payTrend.recent != null && u.payTrend.before != null ? u.payTrend.recent - u.payTrend.before : null;

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/risk">{say("Risks", "Riscuri")}</Link> / <Link href={`/risk/${id}`}>{property.name}</Link> /</div>
          <h1>{say(`Unit ${u.code}`, `Unitatea ${u.code}`)}</h1>
          <div className="bar" style={{ marginTop: 8 }}>
            <span className="muted">{u.floor}, {num(u.gla, L, 0)} {L === "ro" ? "mp" : "sqm"}</span>
            {l ? <span className="badge let">{say("Let", "Închiriat")}</span> : u.lettable ? <span className="badge vacant">{say("Empty", "Liber")}</span> : <span className="badge">{say("Not lettable", "Neînchiriabil")}</span>}
            <Link className="btn sm" href={`/properties/${id}`}>{say("Open the property", "Deschide proprietatea")}</Link>
          </div>
        </div>
      </div>

      {sp.stage && <div className="notice ok" role="status">{say("Renewal stage saved.", "Stadiul reînnoirii a fost salvat.")}</div>}
      <section id="plan" className="risk-section" style={{ marginTop: 8 }}>
        <h2>{say("Outlook and next step", "Perspectivă și pasul următor")}</h2>
        <div className="grid g2">
          <div className="card">
            {u.plan ? (
              <>
                <div className="bar"><StatusBadge item={u.plan} locale={L} />{u.plan.actBy && u.plan.status !== "on_track" && <span className="muted small">{say("talks from", "discuții din")} {date(u.plan.actBy, L)}</span>}</div>
                <p style={{ marginBottom: 4 }}>{u.plan.situation[L]}</p>
                <p className="plan-next" style={{ marginTop: 0 }}>{u.plan.next[L]}</p>
              </>
            ) : l ? (
              <p style={{ marginTop: 0 }}>{say("No lease event in the planning window. Nothing to do for now.", "Niciun eveniment de contract în perioada de planificare. Nimic de făcut deocamdată.")}</p>
            ) : (
              <p style={{ marginTop: 0 }}>{say("The unit is empty.", "Unitatea este liberă.")}</p>
            )}
            {l && ctx.canWrite && <StageForm item={{ leaseId: l.leaseId, stage: u.outlook?.stage ?? null, title: l.tenantName }} locale={L} back={`/risk/${id}/${unitId}`} />}
            {u.notes.length > 0 && (
              <ul className="watchlist" style={{ marginTop: 10 }}>
                {u.notes.map((f, i) => <li key={i} className="watch"><Level level={f.level} locale={L} /><div className="grow">{f.text[L]}</div><span /></li>)}
              </ul>
            )}
          </div>
          {u.outlook && (
            <div className="card">
              <h3 className="sub-h">{say("What to budget for this lease, next 12 months", "Ce să bugetezi pentru acest contract, 12 luni")}</h3>
              <table className="tbl"><tbody>
                <tr><td>{say("Chance the tenant stays, for this type of space", "Șansa ca chiriașul să rămână, pentru acest tip de spațiu")}</td><td className="num">{pct(u.outlook.baseChance, L, 0)}</td></tr>
                <tr><td>{say("Renewal stage recorded", "Stadiul reînnoirii înregistrat")}</td><td className="num">{STAGES.find((x) => x.key === (u.outlook!.stage ?? "none"))?.[L]}</td></tr>
                <tr><td><b>{say("Chance used", "Șansa folosită")}</b></td><td className="num"><b>{pct(u.outlook.chance, L, 0)}</b></td></tr>
                <tr><td>{say("Months empty if the tenant leaves", "Luni libere dacă chiriașul pleacă")}</td><td className="num">{num(u.outlook.downtime, L, 0)}</td></tr>
                <tr><td>{say("Expected rent lost while empty, next 12 months", "Chirie pierdută așteptată cât e liber, 12 luni")}</td><td className="num">{money(u.outlook.voidLoss, cur, L, { compact: false })}</td></tr>
                <tr><td>{say("Expected letting fees and rent-free months", "Comisioane și luni gratuite așteptate")}</td><td className="num">{money(u.outlook.lettingCost, cur, L, { compact: false })}</td></tr>
                <tr><td>{say(`Tenant failing: ${pct(u.outlook.pd, L, 1)} a year x rent lost, less security`, `Chiriaș în dificultate: ${pct(u.outlook.pd, L, 1)} pe an x chiria pierdută, minus garanții`)}</td><td className="num">{money(u.outlook.creditLoss, cur, L, { compact: false })}</td></tr>
                <tr><td><b>{say("To budget, tenant failing included", "De bugetat, cu tot cu riscul de neplată")}</b></td><td className="num"><b>{money(u.outlook.total, cur, L, { compact: false })}</b></td></tr>
              </tbody></table>
              <p className="muted small">{say("The figure on the left is about the lease ending only. The assumptions are the organization's, under Risks, Targets and assumptions.", "Cifra din stânga privește doar finalul contractului. Ipotezele sunt ale organizației, în Riscuri, Ținte și ipoteze.")}</p>
            </div>
          )}
        </div>
      </section>

      {l ? (
        <div className="grid g2 risk-section">
          <div className="card">
            <h3 className="sub-h">{say("Tenant and lease", "Chiriaș și contract")}</h3>
            <dl className="facts">
              <div><dt>{say("Tenant", "Chiriaș")}</dt><dd><TenantLink id={l.tenantId} name={l.tenantName} /></dd></div>
              <div><dt>{say("Credit grade", "Nota de credit")}</dt><dd>{l.tenantKind === "natural_person" ? <span className="muted">{say("Private individual, not graded", "Persoană fizică, fără notă")}</span> : l.creditGrade == null ? <Link className="link" href={`/risk/${id}#tenants`}>{say("Add a grade", "Adaugă o notă")}</Link> : <span className={`badge ${l.creditGrade >= 5 ? "bad" : l.creditGrade >= 4 ? "warn" : ""}`}>{gradeLabel(l.creditGrade, L)}</span>}</dd></div>
              <div><dt>{say("Sector", "Domeniu")}</dt><dd>{l.sector ? sectorLabel(L, l.sector) : "–"}</dd></div>
              <div><dt>{say("Lease ends", "Contractul expiră")}</dt><dd>{date(l.end, L)}</dd></div>
              <div><dt>{say("Tenant can break", "Chiriașul poate rezilia")}</dt><dd>{l.breakDate ? date(l.breakDate, L) : say("No break option", "Fără opțiune de reziliere")}</dd></div>
              <div><dt>{say("Months to the next event", "Luni până la următorul eveniment")}</dt><dd>{u.monthsToEvent == null ? "–" : num(Math.max(0, u.monthsToEvent), L, 1)}</dd></div>
              <div><dt>{say("Share of the building's rent", "Pondere din chiria clădirii")}</dt><dd>{pct(u.shareOfProperty, L, 1)}</dd></div>
            </dl>
          </div>
          <div className="card">
            <h3 className="sub-h">{say("Rent and security", "Chirie și garanții")}</h3>
            <dl className="facts">
              <div><dt>{say("Rent a month", "Chirie pe lună")}</dt><dd>{money(l.contractedRent, cur, L, { compact: false })}</dd></div>
              <div><dt>{say("Rent per sqm", "Chirie pe mp")}</dt><dd>{money(u.rentPerSqm, cur, L, { compact: false, digits: 2 })}</dd></div>
              <div><dt>{say("Market rent per sqm", "Chirie de piață pe mp")}</dt><dd>{money(u.ervPerSqm, cur, L, { compact: false, digits: 2 })}</dd></div>
              <div><dt>{say("Against market", "Față de piață")}</dt><dd>{u.ervGapPct == null ? "–" : `${u.ervGapPct > 0 ? "+" : ""}${pct(u.ervGapPct, L, 0)}`}{u.ervGapPct != null && u.ervGapPct > 0.15 && <span className="urgent warn">{say("above market", "peste piață")}</span>}{u.ervGapPct != null && u.ervGapPct < -0.15 && <span className="urgent warn">{say("below market", "sub piață")}</span>}</dd></div>
              <div><dt>{say("Deposits and guarantees", "Garanții")}</dt><dd>{money(l.security ?? 0, cur, L, { compact: false })}</dd></div>
              <div><dt>{say("Months of rent held", "Luni de chirie acoperite")}</dt><dd>{u.securityMonths == null ? "–" : num(u.securityMonths, L, 1)}</dd></div>
            </dl>
          </div>
          <div className="card">
            <h3 className="sub-h">{say("Late rent", "Chirie întârziată")}</h3>
            {ds.tracksPayments ? (
              a.total > 0.5 ? (
                <>
                  <div className="big">{money(a.total, cur, L, { compact: false })}</div>
                  <div className="aging" aria-hidden="true">
                    <i style={{ width: `${(a.d0_30 / agingTotal) * 100}%`, background: "var(--line-3)" }} />
                    <i style={{ width: `${(a.d31_60 / agingTotal) * 100}%`, background: "var(--warn)" }} />
                    <i style={{ width: `${(a.d61_90 / agingTotal) * 100}%`, background: "color-mix(in oklch, var(--warn), var(--bad))" }} />
                    <i style={{ width: `${(a.d90plus / agingTotal) * 100}%`, background: "var(--bad)" }} />
                  </div>
                  <table className="tbl"><tbody>
                    <tr><td>{say("Up to 30 days", "Până la 30 de zile")}</td><td className="num">{money(a.d0_30, cur, L, { compact: false })}</td></tr>
                    <tr><td>{say("31 to 60 days", "31-60 de zile")}</td><td className="num">{money(a.d31_60, cur, L, { compact: false })}</td></tr>
                    <tr><td>{say("61 to 90 days", "61-90 de zile")}</td><td className="num">{money(a.d61_90, cur, L, { compact: false })}</td></tr>
                    <tr><td>{say("More than 90 days", "Peste 90 de zile")}</td><td className="num"><b>{money(a.d90plus, cur, L, { compact: false })}</b></td></tr>
                  </tbody></table>
                </>
              ) : <p className="muted">{say("Nothing overdue.", "Nimic restant.")}</p>
            ) : <p className="muted">{say("Payments are not recorded yet, so late rent cannot be measured.", "Plățile nu sunt încă înregistrate, deci întârzierile nu pot fi măsurate.")}</p>}
            <table className="tbl"><tbody>
              <tr><td>{say("Average days late, last 3 months", "Zile medii de întârziere, ultimele 3 luni")}</td><td className="num"><b>{u.payTrend.recent == null ? "–" : num(u.payTrend.recent, L, 0)}</b>{trend != null && trend > 10 && <span className="urgent warn">{say("paying later", "plătește mai târziu")}</span>}</td></tr>
              <tr><td>{say("Average days late, the 9 months before", "Zile medii de întârziere, cele 9 luni dinainte")}</td><td className="num">{u.payTrend.before == null ? "–" : num(u.payTrend.before, L, 0)}</td></tr>
            </tbody></table>
          </div>
          <BuildingRisk />
        </div>
      ) : (
        <div className="grid g2 risk-section">
          <div className="card">
            <h3 className="sub-h">{say("Empty space", "Spațiu liber")}</h3>
            <dl className="facts">
              <div><dt>{say("Empty since", "Liber din")}</dt><dd>{u.vacantDays == null ? say("Never let in Nerva", "Niciodată închiriat în Nerva") : `${num(u.vacantDays / 30.4375, L, 0)} ${say("months", "luni")}`}</dd></div>
              <div><dt>{say("Market rent lost a month", "Chirie de piață pierdută pe lună")}</dt><dd>{money(u.vacancyCostMonth, cur, L, { compact: false })}</dd></div>
              <div><dt>{say("Market rent per sqm", "Chirie de piață pe mp")}</dt><dd>{money(u.ervPerSqm, cur, L, { compact: false, digits: 2 })}</dd></div>
            </dl>
          </div>
          <BuildingRisk />
        </div>
      )}
    </>
  );

  function BuildingRisk() {
    return (
      <div className="card">
        <h3 className="sub-h">{say("The building's risks", "Riscurile clădirii")}</h3>
        <dl className="facts">
          <div><dt>{say("Seismic class", "Clasa de risc seismic")}</dt><dd>{r?.seismic ? seismicLabel(r.seismic, L) : say("Not recorded", "Neînregistrat")}</dd></div>
          <div><dt>{say("Energy class", "Clasa energetică")}</dt><dd>{r?.epc ?? say("Not recorded", "Neînregistrat")}</dd></div>
          <div><dt>{say("Flood zone", "Zonă inundabilă")}</dt><dd>{r?.floodZone == null ? say("Not recorded", "Neînregistrat") : r.floodZone ? say("Yes", "Da") : say("No", "Nu")}</dd></div>
          <div><dt>{say("Insured until", "Asigurat până la")}</dt><dd>{date(r?.insuranceEndsOn, L)}</dd></div>
        </dl>
        <Link className="link small" href={`/risk/${id}#profile`}>{say("The building's risk profile", "Profilul de risc al clădirii")}</Link>
      </div>
    );
  }
}
