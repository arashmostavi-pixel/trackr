import Link from "next/link";
import { redirect } from "next/navigation";
import { requireCtx } from "@/lib/context";
import { ENTITIES } from "@/lib/entities";
import { entityLabel, groupLabel } from "@/lib/entity-labels";
import { sayer, tr } from "@/lib/i18n";

export default async function DataIndex() {
  const ctx = await requireCtx();
  if (!ctx.canWrite) redirect("/");
  const t = tr(ctx.locale);
  const groups = [...new Set(ENTITIES.map((e) => e.group))];
  return (
    <>
      <div className="top"><div><div className="crumbs"><Link href="/settings">{t("settings.title")}</Link> /</div><h1>{sayer(ctx.locale)("All records", "Toate înregistrările")}</h1></div></div>
      <p className="muted">{t("data.intro")}</p>
      <div className="grid g3">
        {groups.map((g) => (
          <section className="card" key={g}>
            <header><h3>{groupLabel(g, ctx.locale)}</h3></header>
            {ENTITIES.filter((e) => e.group === g).map((e) => (
              <div key={e.key} style={{ padding: "3px 0" }}>
                <Link className="link" href={`/data/${e.key}`}>{entityLabel(e, ctx.locale)}</Link>
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
