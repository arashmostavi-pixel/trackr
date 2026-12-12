import type { Period } from "@/lib/context";
import { type Locale, tr } from "@/lib/i18n";
import { PrintButton } from "./client-bits";

/**
 * The page's reporting controls: the date the figures are stated at and what they are compared
 * with. A plain GET form, so every view is a shareable URL. (`org` and `sheet` are accepted for
 * older callers and not shown: the sidebar and the page title already say both.)
 */
export function PeriodBar({ period, locale, excelHref, action }: { period: Period; locale: Locale; excelHref?: string; action: string; org?: string; sheet?: string }) {
  const t = tr(locale);
  const ro = locale === "ro";
  return (
    <form className="titleblock noprint" method="get" action={action} aria-label={ro ? "Data și comparația paginii" : "Page date and comparison"}>
      <label className="tb-cell" htmlFor="asOf">
        <span className="tb-lab">{t("period.asOf")}</span>
        <input id="asOf" type="date" name="asOf" defaultValue={period.asOf} max={new Date().toISOString().slice(0, 10)} />
      </label>
      <label className="tb-cell" htmlFor="compare">
        <span className="tb-lab">{t("period.compare")}</span>
        <select id="compare" name="compare" defaultValue={period.compare}>
          <option value="yoy">{t("period.yoy")}</option>
          <option value="qoq">{t("period.qoq")}</option>
          <option value="none">{t("period.none")}</option>
        </select>
      </label>
      <div className="tb-cell tb-acts">
        <button className="btn" type="submit">{t("period.apply")}</button>
        {excelHref && <a className="btn" href={excelHref}>{t("action.excel")}</a>}
        <PrintButton label={t("action.print")} />
      </div>
    </form>
  );
}
