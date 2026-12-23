import { schema } from "@trackr/db";
import { actionPlan, riskProfile, stressTest, today, unitRiskList } from "@trackr/domain";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { TenantLink } from "@/components/tenant-link";
import { notFound } from "next/navigation";
import {
  EpcBars, FamilyCards, gradeLabel, points, IndicatorRows, IndicatorTable, InfoRow, RateShock, RefiTable, seismicLabel, StatusBadge, StressTable, TenantTable, ActionPlanGroups,
} from "@/components/risk-view";
import { Method, RefiForm, RiskTabsNav, StageForm, StressForm } from "@/components/risk-forms";
import { getRiskSettings } from "@/lib/risk-store";
import { inOrg, requireCtx } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { date, money, num, pct } from "@/lib/format";
import { sayer, typeLabel } from "@/lib/i18n";
import { riskParams } from "@/lib/risk-params";
import { saveRiskProfileAction, saveTenantGradeAction } from "../actions";

/** One property as a lender would review it: its signals, its loans, tenants and units, and its physical risks. */
export default async function PropertyRiskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const say = sayer(ctx.locale);
  const L = ctx.locale;
  const cur = ctx.currency;
  const sp = await searchParams;
  const asOf = today();
  const rp = riskParams(sp);
  const [ds, dash, settings] = await Promise.all([getDataset(ctx.orgId, ctx.userId, asOf), getDashboard(ctx.orgId, ctx.userId, asOf), getRiskSettings(ctx)]);
  const property = ds.properties.find((p) => p.id === id);
  if (!property) notFound();
  const [raw] = await inOrg(ctx, (tx) => tx.select().from(schema.property).where(eq(schema.property.id, id)));
  if (!raw) notFound();

  const scope = new Set([id]);
  const kpis = dash.properties.find((p) => p.id === id)?.kpis;
  const profile = riskProfile(ds, scope, { refi: rp.refi, kpis, settings });
  const items = actionPlan(ds, profile, scope);
  const stress = stressTest(ds, scope, rp.stress);
  const units = unitRiskList(ds, id, settings);
  const d = profile.debt;
  const inc = profile.income;
  const hasRent = property.type !== "land" && property.type !== "development";
  const r = property.risk;
  const propLeases = ds.leases.filter((l) => l.propertyId === id);
  const tenants = [...new Map(propLeases.filter((l) => l.tenantKind !== "natural_person").map((l) => [l.tenantGroupId, { id: l.tenantGroupId, name: l.tenantName, grade: l.creditGrade ?? null }])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const people = new Set(propLeases.filter((l) => l.tenantKind === "natural_person").map((l) => l.tenantId)).size;
  const insuredCover = r?.sumInsured != null && property.value ? r.sumInsured / property.value : null;
  const tri = (v: boolean | null | undefined, yes: string, no: string) => (v == null ? <span className="muted">{say("Not recorded", "Neînregistrat")}</span> : v ? yes : no);
  const err = typeof sp.error === "string" ? sp.error : null;

  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs"><Link href="/risk">{say("Risks", "Riscuri")}</Link> /</div>
          <h1>{property.name}</h1>
          <div className="bar" style={{ marginTop: 8 }}>
            <span className="muted">{[typeLabel(L, property.type), property.city].filter(Boolean).join(", ")}</span>
            <span className="muted">{say("Value", "Valoare")} {money(property.value, cur, L)}{property.valueIsFallback ? say(" at cost", " la cost") : ""}</span>
            <Link className="btn sm" href={`/properties/${id}`}>{say("Open the property", "Deschide proprietatea")}</Link>
            <a className="btn sm" href={`/api/export/risk${rp.query({ property: id })}`}>{say("Export to Excel", "Exportă în Excel")}</a>
          </div>
        </div>
      </div>
      {err && <div className="notice err" role="alert">{err}</div>}
      {sp.saved && <div className="notice ok" role="status">{say("Risk profile saved.", "Profilul de risc a fost salvat.")}</div>}
      {sp.graded && <div className="notice ok" role="status">{say("Credit grade saved.", "Nota de credit a fost salvată.")}</div>}
      {sp.stage && <div className="notice ok" role="status">{say("Renewal stage saved.", "Stadiul reînnoirii a fost salvat.")}</div>}

      <RiskTabsNav locale={L} extra={[{ href: "#profile", label: say("Profile", "Profil") }, ...(hasRent ? [{ href: "#tenants", label: say("Tenants", "Chiriași") }, { href: "#units", label: say("Units", "Unități") }] : [])]} />
      <FamilyCards profile={profile} locale={L} />

      <section id="plan" className="risk-section">
        <h2>{say("Action plan", "Plan de acțiune")}</h2>
        <div className="card"><ActionPlanGroups items={items} locale={L} currency={cur} stageForm={ctx.canWrite ? (w) => <StageForm item={w} locale={L} back={`/risk/${id}`} /> : undefined} /></div>
      </section>

      <section id="profile" className="risk-section">
        <h2>{say("Risk profile", "Profil de risc")}</h2>
        <p className="lede">{say("The building's physical and regulatory facts. Fill in what you know; empty fields show as no data, never as fine.", "Datele fizice și de reglementare ale clădirii. Completează ce știi; câmpurile goale apar ca fără date, niciodată ca în regulă.")}</p>
        <div className="card">
          <dl className="facts">
            <div><dt>{say("Energy class", "Clasa energetică")}</dt><dd>{r?.epc ? <span className={`badge ${r.epc === "F" || r.epc === "G" ? "bad" : r.epc === "E" ? "warn" : ""}`}>{r.epc}</span> : <span className="muted">{say("Not recorded", "Neînregistrat")}</span>}</dd></div>
            <div><dt>{say("Energy use", "Consum de energie")}</dt><dd>{r?.energyKwhSqmYear == null ? "–" : `${num(r.energyKwhSqmYear, L, 0)} kWh/${L === "ro" ? "mp" : "sqm"}/${say("year", "an")}`}</dd></div>
            <div><dt>{say("Seismic class", "Clasa de risc seismic")}</dt><dd>{r?.seismic ? <span className={`badge ${r.seismic === "RsI" ? "bad" : r.seismic === "RsII" ? "warn" : ""}`}>{seismicLabel(r.seismic, L)}</span> : <span className="muted">{say("Not recorded", "Neînregistrat")}</span>}</dd></div>
            <div><dt>{say("Year built", "Anul construcției")}</dt><dd>{property.yearBuilt ?? "–"}{property.yearBuilt != null && property.yearBuilt < 1978 && (r?.seismic == null || r.seismic === "not_assessed") && <span className="urgent warn">{say("needs a survey", "necesită expertiză")}</span>}</dd></div>
            <div><dt>{say("Flood zone", "Zonă inundabilă")}</dt><dd>{tri(r?.floodZone, say("Yes", "Da"), say("No", "Nu"))}</dd></div>
            <div><dt>{say("Sum insured", "Sumă asigurată")}</dt><dd>{r?.sumInsured == null ? "–" : <>{money(r.sumInsured, cur, L)} <span className="muted small">{insuredCover == null ? "" : say(`${pct(insuredCover, L, 0)} of value`, `${pct(insuredCover, L, 0)} din valoare`)}</span></>}</dd></div>
            <div><dt>{say("Insured until", "Asigurat până la")}</dt><dd>{date(r?.insuranceEndsOn, L)}{r?.insuranceEndsOn && r.insuranceEndsOn < asOf ? <span className="urgent">{say("expired", "expirată")}</span> : r?.insuranceEndsOn && profile.physical.insuranceEndingSoon.length ? <span className="urgent warn">{say("ends soon", "expiră curând")}</span> : null}</dd></div>
            <div><dt>{say("Fire safety permit (ISU)", "Autorizație ISU")}</dt><dd>{tri(r?.fireSafetyPermit, say("In force", "În vigoare"), say("Missing", "Lipsă"))}</dd></div>
          </dl>
          {ctx.canWrite && (
            <details className="more" open={!!err}>
              <summary>{say("Edit the risk profile", "Editează profilul de risc")}</summary>
              <form action={saveRiskProfileAction} className="risk-form">
                <input type="hidden" name="propertyId" value={id} />
                <div className="form-grid">
                  <label className="field"><span>{say("Energy class (EPC)", "Clasa energetică")}</span>
                    <select name="epcClass" defaultValue={raw.epcClass ?? ""}><option value="">{say("Not recorded", "Neînregistrat")}</option>{["A+", "A", "B", "C", "D", "E", "F", "G"].map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
                  <label className="field"><span>{say("Energy use, kWh per sqm a year", "Consum, kWh pe mp pe an")}</span><input type="text" inputMode="decimal" name="energy" defaultValue={raw.energyKwhSqmYear ?? ""} placeholder="145" /></label>
                  <label className="field"><span>{say("Seismic class", "Clasa de risc seismic")}</span>
                    <select name="seismicClass" defaultValue={raw.seismicClass ?? ""}><option value="">{say("Not recorded", "Neînregistrat")}</option>{(["RsI", "RsII", "RsIII", "RsIV", "not_assessed"] as const).map((c) => <option key={c} value={c}>{seismicLabel(c, L)}</option>)}</select></label>
                  <label className="field"><span>{say("Year built", "Anul construcției")}</span><input type="text" inputMode="numeric" name="yearBuilt" defaultValue={raw.yearBuilt ?? ""} placeholder="2008" /></label>
                  <label className="field"><span>{say("In a flood zone", "În zonă inundabilă")}</span>
                    <select name="floodZone" defaultValue={raw.floodZone == null ? "" : raw.floodZone ? "yes" : "no"}><option value="">{say("Not recorded", "Neînregistrat")}</option><option value="no">{say("No", "Nu")}</option><option value="yes">{say("Yes", "Da")}</option></select></label>
                  <label className="field"><span>{say("Fire safety permit (ISU)", "Autorizație ISU")}</span>
                    <select name="fireSafetyPermit" defaultValue={raw.fireSafetyPermit == null ? "" : raw.fireSafetyPermit ? "yes" : "no"}><option value="">{say("Not recorded", "Neînregistrat")}</option><option value="yes">{say("In force", "În vigoare")}</option><option value="no">{say("Missing", "Lipsă")}</option></select></label>
                  <label className="field"><span>{say("Sum insured", "Sumă asigurată")}</span><input type="text" inputMode="decimal" name="sumInsured" defaultValue={raw.sumInsured ?? ""} placeholder="9.000.000" /></label>
                  <label className="field"><span>{say("Currency", "Valuta")}</span><select name="currency" defaultValue={raw.sumInsuredCurrency ?? "EUR"}><option>EUR</option><option>RON</option></select></label>
                  <label className="field"><span>{say("Insured until", "Asigurat până la")}</span><input type="date" name="insuranceEndsOn" defaultValue={raw.insuranceEndsOn ?? ""} /></label>
                </div>
                <button className="btn primary" type="submit">{say("Save risk profile", "Salvează profilul de risc")}</button>
              </form>
            </details>
          )}
        </div>
      </section>

      <section id="leverage" className="risk-section">
        <h2>{say("Leverage and debt service", "Îndatorare și serviciul datoriei")}</h2>
        {d.loans.length === 0 ? (
          <p className="lede">{say("No loan is secured on this property.", "Niciun credit nu este garantat cu această proprietate.")}</p>
        ) : (
          <>
            <p className="lede">{say("Figures for the loans secured on this property, measured on each loan's whole security, which may include other buildings.", "Cifre pentru creditele garantate cu această proprietate, măsurate pe toate garanțiile fiecărui credit, care pot include și alte clădiri.")}</p>
            <div className="grid g2">
              <div className="card"><IndicatorTable profile={profile} family="leverage" locale={L} /></div>
              <div className="card">
                <table className="tbl risk-ind"><tbody>
                  <InfoRow label={say("Debt owed", "Datorie")} value={money(d.balance, cur, L)} />
                  <InfoRow label={say("Value of the security", "Valoarea garanțiilor")} value={money(d.securityValue, cur, L)} />
                  <InfoRow label={say("Value can fall before an LTV limit is breached", "Scăderea valorii până la depășirea limitei LTV")} value={d.valueFallToBreach == null ? "–" : pct(d.valueFallToBreach, L, 1)} />
                  <InfoRow label={say("NOI can fall before an ICR or DSCR limit is breached", "Scăderea NOI până la depășirea limitei ICR sau DSCR")} value={d.noiFallToBreach == null ? "–" : pct(d.noiFallToBreach, L, 1)} />
                </tbody></table>
              </div>
            </div>
          </>
        )}
      </section>

      {d.loans.length > 0 && (
        <>
          <section id="refinancing" className="risk-section">
            <h2>{say("Refinancing", "Refinanțare")}</h2>
            <div className="grid g23">
              <div className="card"><RefiTable loans={d.loans} locale={L} currency={cur} /></div>
              <div className="card">
                <table className="tbl risk-ind"><tbody><IndicatorRows profile={profile} keys={["due24", "exitLtv", "refiGap"]} locale={L} /></tbody></table>
                <RefiForm locale={L} refi={rp.refi} sp={sp} />
              </div>
            </div>
          </section>
          <section id="rates" className="risk-section">
            <h2>{say("Interest rates and currency", "Dobânzi și curs valutar")}</h2>
            <div className="grid g2">
              <div className="card"><IndicatorTable profile={profile} family="rates" locale={L} /></div>
              <div className="card"><RateShock profile={profile} locale={L} currency={cur} /></div>
            </div>
          </section>
        </>
      )}

      {hasRent && (
        <section id="income" className="risk-section">
          <h2>{say("Income and tenants", "Venituri și chiriași")}</h2>
          <div className="grid g2">
            <div className="card">
              <IndicatorTable profile={profile} family="income" locale={L} extra={<>
                <InfoRow label={say("Expected loss: months empty after tenants leave", "Pierdere așteptată: luni libere după plecarea chiriașilor")} value={money(inc.expected.void, cur, L)} />
                <InfoRow label={say("Expected loss: letting fees and rent-free months", "Pierdere așteptată: comisioane și luni gratuite")} value={money(inc.expected.letting, cur, L)} />
                <InfoRow label={say("Expected loss: tenants failing", "Pierdere așteptată: chiriași în dificultate")} value={money(inc.expected.credit, cur, L)} />
              </>} />
            </div>
            <div className="card" id="tenants">
              <h3 className="sub-h">{say("Tenant credit grades", "Notele de credit ale chiriașilor")}</h3>
              <p className="muted small" style={{ marginTop: 0 }}>{say("1 very strong, 2 strong, 3 adequate, 4 weak, 5 distressed. Use a credit bureau report or your own review.", "1 foarte solid, 2 solid, 3 adecvat, 4 slab, 5 în dificultate. Folosește un raport de la biroul de credit sau analiza proprie.")}</p>
              {people > 0 && <p className="small">{say(`${people} private individuals rent here. They are not graded: one-year residential leases and deposits cover that risk.`, `${people} persoane fizice închiriază aici. Nu primesc note: contractele rezidențiale de un an și garanțiile acoperă acest risc.`)}</p>}
              <table className="tbl">
                <tbody>
                  {tenants.map((t) => (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td>
                        {ctx.canWrite ? (
                          <form action={saveTenantGradeAction} className="bar">
                            <input type="hidden" name="tenantId" value={t.id} />
                            <input type="hidden" name="back" value={`/risk/${id}`} />
                            <select name="grade" defaultValue={t.grade == null ? "" : String(t.grade)} aria-label={say(`Credit grade of ${t.name}`, `Nota de credit pentru ${t.name}`)}>
                              <option value="">{gradeLabel(null, L)}</option>
                              {[1, 2, 3, 4, 5].map((g) => <option key={g} value={g}>{gradeLabel(g, L)}</option>)}
                            </select>
                            <button className="btn sm" type="submit">{say("Save", "Salvează")}</button>
                          </form>
                        ) : (
                          <span>{gradeLabel(t.grade, L)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card" style={{ marginTop: 12 }}>
            <h3 className="sub-h">{say("Tenants by rent", "Chiriașii după chirie")}</h3>
            <TenantTable profile={profile} locale={L} currency={cur} max={50} />
          </div>
        </section>
      )}

      {hasRent && (
        <section id="units" className="risk-section">
          <h2>{say("Units", "Unități")}</h2>
          <p className="lede">{say("Each unit with the chance its tenant stays, the expected cost over the next 12 months and anything worth a look. Choose a unit for the detail.", "Fiecare unitate cu șansa ca chiriașul să rămână, costul așteptat pe următoarele 12 luni și ce merită revăzut. Alege o unitate pentru detalii.")}</p>
          <div className="card scroll">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{say("Unit", "Unitate")}</th>
                  <th>{say("Tenant", "Chiriaș")}</th>
                  <th className="num">{say("Area", "Suprafață")}</th>
                  <th className="num">{say("Rent against market", "Chirie față de piață")}</th>
                  <th>{say("Next end or break", "Următoarea expirare sau reziliere")}</th>
                  <th className="num">{say("Chance of staying", "Șansa de a rămâne")}</th>
                  <th className="num">{say("Expected cost, 12 months", "Cost așteptat, 12 luni")}</th>
                  <th>{say("Status", "Stare")}</th>
                </tr>
              </thead>
              <tbody>
                {units.filter((u) => u.lettable).sort((a, b) => (b.outlook?.total ?? 0) - (a.outlook?.total ?? 0) || a.code.localeCompare(b.code)).map((u) => {
                  return (
                    <tr key={u.unitId}>
                      <td><Link className="link" href={`/risk/${id}/${u.unitId}`}><b>{u.code}</b></Link><div className="muted small">{u.floor}</div></td>
                      <td>{u.lease ? <><TenantLink id={u.lease.tenantId} name={u.lease.tenantName} />{u.lease.creditGrade != null && <div className="muted small">{gradeLabel(u.lease.creditGrade, L)}</div>}</> : <span className="badge vacant">{say("Empty", "Liber")}</span>}</td>
                      <td className="num">{num(u.gla, L, 0)} {L === "ro" ? "mp" : "sqm"}</td>
                      <td className="num">{u.ervGapPct == null ? "–" : `${u.ervGapPct > 0 ? "+" : ""}${pct(u.ervGapPct, L, 0)}`}</td>
                      <td className="nowrap">{u.eventDate ? <>{date(u.eventDate, L)}<div className="muted small">{u.event === "break" ? say("tenant break", "reziliere chiriaș") : say("lease end", "expirare")}</div></> : "–"}</td>
                      <td className="num">{u.outlook && u.outlook.monthsTo <= 24 ? pct(u.outlook.chance, L, 0) : "–"}</td>
                      <td className="num">{u.outlook ? money(u.outlook.total, cur, L) : u.vacancyCostMonth ? say(`${money(u.vacancyCostMonth, cur, L)} a month empty`, `${money(u.vacancyCostMonth, cur, L)} pe lună liber`) : "–"}</td>
                      <td>{u.plan ? <StatusBadge item={u.plan} locale={L} /> : null}{u.notes.length > 0 && <div className="small muted">{u.notes[0]!.text[L]}{u.notes.length > 1 ? say(` And ${u.notes.length - 1} more.`, ` Și încă ${u.notes.length - 1}.`) : ""}</div>}{!u.plan && !u.notes.length && <span className="muted small">{say("Nothing to do", "Nimic de făcut")}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section id="asset" className="risk-section">
        <h2>{say("Asset and collateral", "Active și garanții")}</h2>
        <div className="grid g2">
          <div className="card"><IndicatorTable profile={profile} family="asset" locale={L} /></div>
          <div className="card">
            <h3 className="sub-h">{say("If valuation yields rise", "Dacă cresc randamentele de evaluare")}</h3>
            <table className="tbl">
              <thead><tr><th>{say("Yield rises by", "Randamentul crește cu")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("Change", "Variație")}</th></tr></thead>
              <tbody>
                {profile.asset.yieldShift.map((y) => <tr key={y.bp}><td>{points(y.bp, L)}</td><td className="num">{money(y.value, cur, L)}</td><td className="num neg">{money(y.change, cur, L)}</td></tr>)}
              </tbody>
            </table>
            <p className="muted small">{property.capRate ? say(`Valuer's yield ${pct(property.capRate, L, 2)}.`, `Randamentul evaluatorului ${pct(property.capRate, L, 2)}.`) : say("No valuer's yield recorded: NOI / value is used.", "Fără randament de la evaluator: se folosește NOI / valoare.")}</p>
          </div>
        </div>
      </section>

      <section id="physical" className="risk-section">
        <h2>{say("Physical and regulatory", "Risc fizic și reglementar")}</h2>
        <div className="grid g2">
          <div className="card"><IndicatorTable profile={profile} family="physical" locale={L} /></div>
          <div className="card"><h3 className="sub-h">{say("Energy class", "Clasa energetică")}</h3><EpcBars items={profile.physical.epc} locale={L} currency={cur} /></div>
        </div>
      </section>

      <section id="stress" className="risk-section">
        <h2>{say("Stress test", "Test de stres")}</h2>
        <div className="grid g23">
          <div className="card"><StressTable r={stress} locale={L} currency={cur} /></div>
          <div className="card"><StressForm locale={L} stressKey={rp.stressKey} stress={rp.stress} sp={sp} /></div>
        </div>
      </section>

      <Method locale={L} />
    </>
  );
}
