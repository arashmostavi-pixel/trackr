import type { Period } from "@/lib/context";
import { type Locale, tr } from "@/lib/i18n";
import { PrintButton } from "./client-bits";

/**
 * The page's title block (cartuș): who the sheet belongs to, what it shows, the date it is drawn at
 * and what it is compared with. A plain GET form, so every view is a shareable URL.
 */
export function PeriodBar({ period, locale, excelHref, action, org, sheet }: { period: Period; locale: Locale; excelHref?: string; action: string; org?: string; sheet?: string }) {
  const t = tr(locale);
  const ro = locale === "ro";
  return (
    <form className="titleblock noprint" method="get" action={action} aria-label={ro ? "Data și comparația paginii" : "Page date and comparison"}>
      {org && (
        <div className="tb-cell tb-wide">
          <span className="tb-lab">{ro ? "Proprietar" : "Owner"}</span>
          <span className="tb-val">{org}</span>
        </div>
      )}
      {sheet && (
        <div className="tb-cell tb-wide">
          <span className="tb-lab">{ro ? "Planșa" : "Sheet"}</span>
          <span className="tb-val">{sheet}</span>
        </div>
      )}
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
