import Link from "next/link";
import { readPeriod, requireCtx } from "@/lib/context";
import { getDashboard } from "@/lib/data";
import { money, num, pct } from "@/lib/format";
import { tr, typeLabel } from "@/lib/i18n";

export default async function PropertiesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireCtx();
  const t = tr(ctx.locale);
  const period = readPeriod(await searchParams);
  const dash = await getDashboard(ctx.orgId, ctx.userId, period.asOf);
  const cur = dash.currency;
  return (
    <>
      <div className="top">
        <div>
          <div className="crumbs">
            <Link href="/">{t("nav.overview")}</Link> /
          </div>
          <h1>{t("nav.properties")}</h1>
        </div>
        <div className="grow" />
        {ctx.canWrite && (
          <Link className="btn noprint" href="/data/property/new">
            {t("action.new")}
          </Link>
        )}
      </div>
      {dash.properties.length === 0 ? (
        <div className="notice">{t("overview.empty")}</div>
      ) : (
        <div className="grid g3" style={{ marginTop: 14 }}>
          {dash.properties.map((p) => (
            <Link key={p.id} href={`/properties/${p.id}`} className="card" style={{ display: "block" }}>
              <header>
                <h3>{p.name}</h3>
                <span className="sub">{typeLabel(ctx.locale, p.type)}</span>
              </header>
              <table className="tbl">
                <tbody>
                  <tr>
                    <td className="muted">{t("col.value")}</td>
                    <td className="num">{money(p.kpis.gav, cur, ctx.locale)}</td>
                    <td className="muted">{t("col.occupancy")}</td>
                    <td className="num">{pct(p.kpis.occPhysical, ctx.locale)}</td>
                  </tr>
                  <tr>
                    <td className="muted">{t("col.noi")}</td>
                    <td className="num">{money(p.kpis.noiTtm || null, cur, ctx.locale)}</td>
                    <td className="muted">{t("col.netYield")}</td>
                    <td className="num">{pct(p.kpis.netYield, ctx.locale, 2)}</td>
                  </tr>
                  <tr>
                    <td className="muted">{t("col.wault")}</td>
                    <td className="num">{p.kpis.waultExpiry == null ? "–" : num(p.kpis.waultExpiry, ctx.locale, 1)}</td>
                    <td className="muted">{t("col.arrears")}</td>
                    <td className={`num ${p.kpis.arrears.total > 0 ? "neg" : ""}`}>{money(p.kpis.arrears.total || null, cur, ctx.locale, { compact: false })}</td>
                  </tr>
                </tbody>
              </table>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
