import { riskProfile, riskTabMatrix, stressTest, today, watchlist } from "@trackr/domain";
import Link from "next/link";
import {
  Coverage, EpcBars, FamilyCards, GradeBars, points, IndicatorRows, IndicatorTable, InfoRow, RateShock, RefiTable, RiskTabHeat, SeismicBars, ShareBars, StressTable, TenantTable, Watchlist,
} from "@/components/risk-view";
import { RefiForm, RiskTabsNav, StressForm, Method } from "@/components/risk-forms";
import { requireCtx } from "@/lib/context";
import { getDashboard, getDataset } from "@/lib/data";
import { money, num, pct } from "@/lib/format";
import { sayer, sectorLabel, typeLabel } from "@/lib/i18n";
import { riskParams } from "@/lib/risk-params";

/**
 * The portfolio as a bank's risk department and a portfolio manager see it: six families of
 * signals, the properties side by side, a watchlist, refinancing, rates, income, assets,
 * physical risk and a stress test. Every figure is a published rule over the recorded data.
 */
export default async function RiskPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const say = sayer(ctx.locale);
  const L = ctx.locale;
  const cur = ctx.currency;
  const sp = await searchParams;
  const asOf = today();
  const params = riskParams(sp);
  const [ds, dash] = await Promise.all([getDataset(ctx.orgId, ctx.userId, asOf), getDashboard(ctx.orgId, ctx.userId, asOf)]);

  if (!ds.properties.length) {
    return (
      <>
        <div className="page-head"><div className="grow"><h1>{say("Risks", "Riscuri")}</h1></div></div>
        <div className="empty">
          <h3>{say("Nothing to measure yet", "Nimic de măsurat încă")}</h3>
          <p>{say("Add a property and import its rent roll. The risk measures fill in as data arrives: loans, valuations, energy and seismic classes, tenant credit grades.", "Adaugă o proprietate și importă situația chiriilor. Indicatorii de risc se completează pe măsură ce apar datele: credite, evaluări, clase energetice și seismice, note de credit ale chiriașilor.")}</p>
          {ctx.canWrite && <div className="bar"><Link className="btn primary" href="/import">{say("Import from Excel", "Importă din Excel")}</Link></div>}
        </div>
      </>
    );
  }

  const profile = riskProfile(ds, undefined, { refi: params.refi, kpis: dash.portfolio });
  const rows = riskTabMatrix(ds, dash, params.refi);
  const items = watchlist(ds, profile, rows);
  const stress = stressTest(ds, undefined, params.stress);
  const d = profile.debt;
  const inc = profile.income;
  const a = profile.asset;
  const ph = profile.physical;

  return (
    <>
      <div className="page-head">
        <div className="grow">
          <h1>{say("Risks", "Riscuri")}</h1>
          <p>{say(
            "What a bank's risk department and a portfolio manager check: whether the rent pays the debt, whether each loan can be refinanced, where income could stop, how reliable the value is, and the physical and energy risks. Every figure uses a fixed rule; point at the i to read it.",
            "Ce verifică departamentul de risc al unei bănci și un administrator de portofoliu: dacă chiria acoperă datoria, dacă fiecare credit poate fi refinanțat, unde s-ar putea opri venitul, cât de sigură este valoarea și riscurile fizice și energetice. Fiecare cifră folosește o regulă fixă; ține cursorul pe i ca să o citești.",
          )}</p>
        </div>
        {ctx.canWrite && <Link className="btn" href="/import?template=property_risk">{say("Import risk data", "Importă date de risc")}</Link>}
      </div>

      <RiskTabsNav locale={L} withHeat />
      <FamilyCards profile={profile} locale={L} />

      <section id="watch" className="risk-section">
        <h2>{say("Watchlist", "Lista de urmărit")}</h2>
        <p className="lede">{say("What a risk committee would ask about first, the most urgent and largest first.", "Ce ar întreba întâi un comitet de risc, în ordinea urgenței și a mărimii.")}</p>
        <div className="card"><Watchlist items={items} locale={L} currency={cur} /></div>
      </section>

      <section id="heat" className="risk-section">
        <h2>{say("Properties side by side", "Proprietățile una lângă alta")}</h2>
        <p className="lede">{say("One row per building with rent. Choose a name to open its risk page, then a unit.", "Un rând pentru fiecare clădire cu chirie. Alege un nume pentru pagina de risc a clădirii, apoi o unitate.")}</p>
        <RiskTabHeat rows={rows} locale={L} href={(id) => `/risk/${id}`} />
      </section>

      <section id="leverage" className="risk-section">
        <h2>{say("Leverage and debt service", "Îndatorare și serviciul datoriei")}</h2>
        <p className="lede">{say("The lender's view: debt against value and against the income that pays it. Figures use each loan's own security.", "Perspectiva băncii: datoria raportată la valoare și la venitul care o plătește. Cifrele folosesc garanțiile fiecărui credit.")}</p>
        <div className="grid g2">
          <div className="card"><IndicatorTable profile={profile} family="leverage" locale={L} /></div>
          <div className="card">
            <table className="tbl risk-ind"><tbody>
              <InfoRow label={say("Debt owed", "Datorie")} value={money(d.balance, cur, L)} />
              <InfoRow label={say("Value of the security", "Valoarea garanțiilor")} value={money(d.securityValue, cur, L)} />
              <InfoRow label={say("NOI of the security, 12 months", "NOI al garanțiilor, 12 luni")} value={money(d.noi, cur, L)} />
              <InfoRow label={say("Basel III LTV band", "Banda LTV Basel III")} value={d.ltvBand == null ? "–" : d.ltvBand === "60" ? say("up to 60%", "până la 60%") : d.ltvBand === "80" ? say("60 to 80%", "60-80%") : say("over 80%", "peste 80%")} tip={say("Banks weight income-producing real estate by LTV band: up to 60%, 60 to 80%, over 80%. A higher band costs the bank more capital, which shows in the price of the loan.", "Băncile ponderează imobilele generatoare de venit pe benzi de LTV: până la 60%, 60-80%, peste 80%. O bandă mai mare cere băncii mai mult capital, ceea ce se vede în costul creditului.")} />
              <InfoRow label={say("Value can fall before an LTV limit is breached", "Scăderea valorii până la depășirea limitei LTV")} value={d.valueFallToBreach == null ? "–" : pct(d.valueFallToBreach, L, 1)} tip={say("The smallest fall, across loans, that would take LTV to its covenant.", "Cea mai mică scădere, între credite, care ar duce LTV la limita din contract.")} />
              <InfoRow label={say("NOI can fall before an ICR or DSCR limit is breached", "Scăderea NOI până la depășirea limitei ICR sau DSCR")} value={d.noiFallToBreach == null ? "–" : pct(d.noiFallToBreach, L, 1)} />
              <InfoRow label={say("Debt per lettable sqm", "Datorie pe mp închiriabil")} value={d.debtPerSqm == null ? "–" : money(d.debtPerSqm, cur, L, { compact: false })} />
            </tbody></table>
          </div>
        </div>
      </section>

      <section id="refinancing" className="risk-section">
        <h2>{say("Refinancing", "Refinanțare")}</h2>
        <p className="lede">{say(
          "For each loan: what is still owed when it ends, and the largest new loan the same property would raise today under the test below. The gap is the equity a sale or the owners must provide. Values are held at today's level.",
          "Pentru fiecare credit: cât rămâne de plată la final și cel mai mare credit nou pe care aceeași proprietate l-ar obține azi la testul de mai jos. Diferența este capitalul pe care trebuie să-l aducă o vânzare sau proprietarii. Valorile rămân la nivelul de azi.",
        )}</p>
        <div className="card"><RefiTable loans={d.loans} locale={L} currency={cur} /></div>
        <div className="grid g2" style={{ marginTop: 12 }}>
          <div className="card">
            <table className="tbl risk-ind"><tbody>
              <IndicatorRows profile={profile} keys={["due24", "exitLtv", "refiGap"]} locale={L} />
              <InfoRow label={say("Due within 12 months", "Scadent în 12 luni")} value={money(d.due12, cur, L)} />
              <InfoRow label={say("Average time to maturity", "Durata medie până la scadență")} value={d.avgYearsLeft == null ? "–" : say(`${num(d.avgYearsLeft, L, 1)} years`, `${num(d.avgYearsLeft, L, 1)} ani`)} />
              <InfoRow label={say("Equity needed in total", "Capital necesar în total")} value={money(d.equityNeeded, cur, L)} />
            </tbody></table>
          </div>
          <div className="card"><RefiForm locale={L} refi={params.refi} sp={sp} /></div>
        </div>
      </section>

      <section id="rates" className="risk-section">
        <h2>{say("Interest rates and currency", "Dobânzi și curs valutar")}</h2>
        <p className="lede">{say("Only floating debt without a swap or cap reprices when rates move. A floating loan with no hedge recorded counts as unhedged.", "Doar datoria variabilă fără swap sau cap se modifică atunci când se mișcă dobânzile. Un credit variabil fără acoperire înregistrată contează ca neacoperit.")}</p>
        <div className="grid g2">
          <div className="card">
            <IndicatorTable profile={profile} family="rates" locale={L} extra={<>
              <InfoRow label={say("Floating-rate debt", "Datorie cu dobândă variabilă")} value={say(`${money(d.floating, cur, L)}, ${pct(d.balance > 0 ? d.floating / d.balance : null, L, 0)} of debt`, `${money(d.floating, cur, L)}, ${pct(d.balance > 0 ? d.floating / d.balance : null, L, 0)} din datorie`)} />
              <InfoRow label={say("Unhedged floating debt, amount", "Datorie variabilă neacoperită, sumă")} value={money(d.unhedged, cur, L)} />
              <InfoRow label={say("Average interest rate", "Dobânda medie")} value={d.avgRate == null ? "–" : pct(d.avgRate, L, 2)} />
            </>} />
          </div>
          <div className="card">
            <h3 className="sub-h">{say("If rates rise", "Dacă cresc dobânzile")}</h3>
            <RateShock profile={profile} locale={L} currency={cur} />
            <h3 className="sub-h" style={{ marginTop: 16 }}>{say("Currency of debt and of rent", "Valuta datoriei și a chiriei")}</h3>
            <table className="tbl"><thead><tr><th>{say("Currency", "Valută")}</th><th className="num">{say("Debt", "Datorie")}</th><th className="num">{say("Rent", "Chirie")}</th></tr></thead>
              <tbody>
                {[...new Set([...d.byCurrency.map((x) => x.key), ...d.rentByCurrency.map((x) => x.key)])].map((c) => (
                  <tr key={c}><td>{c}</td><td className="num">{pct(d.byCurrency.find((x) => x.key === c)?.pct ?? 0, L, 0)}</td><td className="num">{pct(d.rentByCurrency.find((x) => x.key === c)?.pct ?? 0, L, 0)}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">{say("Rent agreed in EUR and invoiced in RON at the BNR rate counts as EUR.", "Chiria stabilită în EUR și facturată în RON la cursul BNR contează ca EUR.")}</p>
          </div>
        </div>
      </section>

      <section id="income" className="risk-section">
        <h2>{say("Income and tenants", "Venituri și chiriași")}</h2>
        <p className="lede">{say("Where rent could stop: leases ending or breakable, weak tenants, late payers, and too much rent from one tenant or sector.", "Unde s-ar putea opri chiria: contracte care expiră sau pot fi reziliate, chiriași slabi, plăți întârziate și prea multă chirie de la un singur chiriaș sau domeniu.")}</p>
        <div className="grid g2">
          <div className="card">
            <IndicatorTable profile={profile} family="income" locale={L} extra={<>
              <InfoRow label={say("At risk from lease ends and breaks", "Expus prin expirări și rezilieri")} value={money(inc.atRisk.events, cur, L)} />
              <InfoRow label={say("At risk from weak tenants", "Expus prin chiriași slabi")} value={money(inc.atRisk.weak, cur, L)} />
              <InfoRow label={say("At risk from late payers", "Expus prin plăți întârziate")} value={money(inc.atRisk.arrears, cur, L)} />
              <InfoRow label={say("Rent at a lease event within 24 months", "Chirie cu expirare sau reziliere în 24 de luni")} value={pct(inc.contractedAnnual > 0 ? inc.events24 / inc.contractedAnnual : null, L, 0)} />
              <InfoRow label={say("Effective number of tenants", "Număr efectiv de chiriași")} value={inc.effectiveTenants == null ? "–" : num(inc.effectiveTenants, L, 1)} tip={say("1 / sum of squared rent shares (HHI). Ten tenants paying equal rent give 10; one large tenant pulls it towards 1.", "1 / suma pătratelor ponderilor din chirie (HHI). Zece chiriași cu chirii egale dau 10; un chiriaș mare o trage spre 1.")} />
              <InfoRow label={say("Top 10 tenants", "Primii 10 chiriași")} value={pct(inc.top10, L, 0)} />
            </>} />
          </div>
          <div className="card">
            <h3 className="sub-h">{say("Rent by tenant credit grade", "Chiria după nota de credit a chiriașului")}</h3>
            <GradeBars profile={profile} locale={L} currency={cur} />
            {ctx.canWrite && <p className="muted small">{say("Grades come from the rent roll, the tenant grades import, or each property's risk page.", "Notele vin din situația chiriilor, importul de note ale chiriașilor sau pagina de risc a fiecărei proprietăți.")} <Link className="link" href="/import?template=tenant_grades">{say("Import grades", "Importă note")}</Link></p>}
            <h3 className="sub-h" style={{ marginTop: 16 }}>{say("Rent by tenant sector", "Chiria după domeniul chiriașului")}</h3>
            <ShareBars items={inc.sectors} locale={L} currency={cur} label={(s) => sectorLabel(L, s.key)} max={6} />
          </div>
        </div>
        <div className="card" style={{ marginTop: 12 }}>
          <h3 className="sub-h">{say("Largest tenants", "Cei mai mari chiriași")}</h3>
          <TenantTable profile={profile} locale={L} currency={cur} />
        </div>
      </section>

      <section id="asset" className="risk-section">
        <h2>{say("Asset and collateral", "Active și garanții")}</h2>
        <p className="lede">{say("How reliable the value is and how it is spread across buildings, places and types.", "Cât de sigură este valoarea și cum este distribuită pe clădiri, locuri și tipuri.")}</p>
        <div className="grid g2">
          <div className="card">
            <IndicatorTable profile={profile} family="asset" locale={L} extra={<>
              <InfoRow label={say("Value still at cost, without a valuation", "Valoare încă la cost, fără evaluare")} value={pct(a.atCostShare, L, 0)} />
              <InfoRow label={say("Value with a valuation older than 12 months", "Valoare cu evaluare mai veche de 12 luni")} value={pct(a.staleValuationShare, L, 0)} />
              <InfoRow label={say("Effective number of assets", "Număr efectiv de active")} value={a.effectiveAssets == null ? "–" : num(a.effectiveAssets, L, 1)} />
              <InfoRow label={say("Planned CAPEX, next 12 months", "CAPEX planificat, următoarele 12 luni")} value={money(a.capex12, cur, L)} />
            </>} />
          </div>
          <div className="card">
            <h3 className="sub-h">{say("If valuation yields rise", "Dacă cresc randamentele de evaluare")}</h3>
            <table className="tbl">
              <thead><tr><th>{say("Yield rises by", "Randamentul crește cu")}</th><th className="num">{say("Value", "Valoare")}</th><th className="num">{say("Change", "Variație")}</th><th className="num">LTV</th></tr></thead>
              <tbody>
                <tr><td>{say("Today", "Azi")}</td><td className="num">{money(a.yieldShift[0] ? a.yieldShift[0].value - a.yieldShift[0].change : null, cur, L)}</td><td className="num">–</td><td className="num">{pct(profile.values.ltv, L, 1)}</td></tr>
                {a.yieldShift.map((y) => (
                  <tr key={y.bp}><td>{points(y.bp, L)}</td><td className="num">{money(y.value, cur, L)}</td><td className="num neg">{money(y.change, cur, L)}</td><td className="num">{pct(y.ltv, L, 1)}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">{say("Value = NOI / yield. The valuer's yield is used when recorded, else NOI / value.", "Valoare = NOI / randament. Se folosește randamentul evaluatorului când există, altfel NOI / valoare.")}</p>
          </div>
        </div>
        <div className="grid g3" style={{ marginTop: 12 }}>
          <div className="card"><h3 className="sub-h">{say("Value by property", "Valoare pe proprietăți")}</h3><ShareBars items={a.byAsset} locale={L} currency={cur} /></div>
          <div className="card"><h3 className="sub-h">{say("Value by city", "Valoare pe orașe")}</h3><ShareBars items={a.byCity} locale={L} currency={cur} label={(s) => (s.key === "n/a" ? say("City not recorded", "Oraș neînregistrat") : s.label)} /></div>
          <div className="card"><h3 className="sub-h">{say("Value by type", "Valoare pe tipuri")}</h3><ShareBars items={a.byType} locale={L} currency={cur} label={(s) => typeLabel(L, s.key)} /></div>
        </div>
      </section>

      <section id="physical" className="risk-section">
        <h2>{say("Physical and regulatory", "Risc fizic și reglementar")}</h2>
        <p className="lede">{say("Earthquake, flood, energy rules, insurance and fire safety. Seismic classes follow Law 212/2022. EU rules require the least efficient buildings, classes E to G, to be renovated first.", "Cutremur, inundații, reguli de energie, asigurare și siguranță la incendiu. Clasele seismice urmează Legea 212/2022. Regulile UE cer renovarea întâi a clădirilor cele mai puțin eficiente, clasele E-G.")}</p>
        <div className="grid g2">
          <div className="card">
            <IndicatorTable profile={profile} family="physical" locale={L} extra={<>
              <InfoRow label={say("Buildings from before 1978 with no seismic survey", "Clădiri dinainte de 1978 fără expertiză seismică")} value={num(ph.preCodeUnassessed, L, 0)} />
              <InfoRow label={say("Average energy use", "Consum mediu de energie")} value={ph.energyIntensity == null ? "–" : `${num(ph.energyIntensity, L, 0)} kWh/m²`} tip={say("From the energy certificates, per sqm per year, weighted by area.", "Din certificatele energetice, pe mp pe an, ponderat cu suprafața.")} />
              <InfoRow label={say("Value without a fire safety permit", "Valoare fără autorizație ISU")} value={pct(ph.noFirePermitShare, L, 0)} />
            </>} />
          </div>
          <div className="card">
            <h3 className="sub-h">{say("Data filled in", "Date completate")}</h3>
            <Coverage profile={profile} locale={L} />
            {ctx.canWrite && <p className="muted small">{say("Fill in from each property's risk page, or import one row per property.", "Completează din pagina de risc a fiecărei proprietăți sau importă un rând pe proprietate.")} <Link className="link" href="/import?template=property_risk">{say("Import risk profiles", "Importă profiluri de risc")}</Link></p>}
          </div>
        </div>
        <div className="grid g2" style={{ marginTop: 12 }}>
          <div className="card"><h3 className="sub-h">{say("Value by seismic class", "Valoare pe clase de risc seismic")}</h3><SeismicBars items={ph.seismic} locale={L} currency={cur} /></div>
          <div className="card"><h3 className="sub-h">{say("Value by energy class", "Valoare pe clase energetice")}</h3><EpcBars items={ph.epc} locale={L} currency={cur} /></div>
        </div>
      </section>

      <section id="stress" className="risk-section">
        <h2>{say("Stress test", "Test de stres")}</h2>
        <p className="lede">{say("Rent falls, costs rise, values fall and unhedged floating debt reprices, all at once, applied loan by loan to each loan's security.", "Chiria scade, costurile cresc, valorile scad și datoria variabilă neacoperită se scumpește, toate odată, aplicate pe garanțiile fiecărui credit.")}</p>
        <div className="grid g23">
          <div className="card"><StressTable r={stress} locale={L} currency={cur} /></div>
          <div className="card"><StressForm locale={L} stressKey={params.stressKey} stress={params.stress} sp={sp} /></div>
        </div>
      </section>

      <Method locale={L} />
    </>
  );
}

