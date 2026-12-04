import { createHash } from "node:crypto";
import { schema, withOrg } from "@trackr/db";
import { computeDashboard, loadDataset, today } from "@trackr/domain";
import { sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { PrintButton } from "@/components/client-bits";
import { PortfolioView } from "@/components/portfolio-view";
import { PropertyView } from "@/components/property-view";
import { db } from "@/lib/db";
import { date } from "@/lib/format";
import { type Locale, tr } from "@/lib/i18n";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

interface Link {
  id: string;
  org_id: string;
  scope_type: string;
  scope_id: string;
  mask_tenant_names: boolean;
  expires_at: Date;
  label: string | null;
  [key: string]: unknown;
}

/** Public, read-only, no sign-in: what an investor or a bank sees through a share link. */
export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const jar = await cookies();
  const locale: Locale = jar.get("trackr_locale")?.value === "ro" ? "ro" : "en";
  const t = tr(locale);

  const hash = createHash("sha256").update(token).digest("hex");
  const found = /^[A-Za-z0-9_-]{20,100}$/.test(token) ? await db().execute<Link>(sql`select * from app.resolve_share_link(${hash})`) : { rows: [] as Link[] };
  const link = found.rows[0];
  if (!link) {
    return (
      <div className="center">
        <div className="card">{t("share.invalid")}</div>
      </div>
    );
  }

  const asOf = today();
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const { ds, orgName } = await withOrg(db(), { orgId: link.org_id }, async (tx) => {
    await tx.insert(schema.shareLinkAccess).values({ orgId: link.org_id, shareLinkId: link.id, ip });
    const [org] = await tx.select({ name: schema.organization.name }).from(schema.organization);
    return { ds: await loadDataset(tx, asOf), orgName: org?.name ?? "" };
  });

  const isProperty = link.scope_type === "property";
  const property = isProperty ? ds.properties.find((p) => p.id === link.scope_id) : null;
  const dash = computeDashboard(ds);

  return (
    <main className="main" style={{ maxWidth: 1280, margin: "0 auto" }} lang={locale}>
      <div className="top">
        <div>
          <div className="crumbs">
            {t("share.readOnly")} {orgName} · {t("period.asOf")} {date(asOf, locale)} · {t("share.expires")} {date(new Date(link.expires_at).toISOString(), locale)}
          </div>
          <h1>{property ? property.name : t("overview.title")}</h1>
        </div>
        <div className="grow" />
        <PrintButton label={t("action.print")} />
      </div>
      {isProperty ? (
        property ? (
          <PropertyView ds={ds} prevDs={null} propertyId={property.id} portfolio={dash.portfolio} compareLabel="" locale={locale} unitHref={null} maskTenants={link.mask_tenant_names} showBenchmark={false} />
        ) : (
          <div className="notice">{t("share.invalid")}</div>
        )
      ) : (
        <PortfolioView dash={dash} tracksPayments={ds.tracksPayments} prev={null} compareLabel="" locale={locale} propertyHref={null} maskTenants={link.mask_tenant_names} />
      )}
    </main>
  );
}
