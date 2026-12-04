import type { Period } from "@/lib/context";
import { type Locale, tr } from "@/lib/i18n";
import { PrintButton } from "./client-bits";

/** As-of month, comparison basis and export buttons. A plain GET form: every view is a shareable URL. */
export function PeriodBar({ period, locale, excelHref, action }: { period: Period; locale: Locale; excelHref?: string; action: string }) {
  const t = tr(locale);
  return (
    <form className="bar noprint" method="get" action={action}>
      <label htmlFor="asOf">{t("period.asOf")}</label>
      <input id="asOf" type="date" name="asOf" defaultValue={period.asOf} max={new Date().toISOString().slice(0, 10)} />
      <label htmlFor="compare">{t("period.compare")}</label>
      <select id="compare" name="compare" defaultValue={period.compare}>
        <option value="yoy">{t("period.yoy")}</option>
        <option value="qoq">{t("period.qoq")}</option>
        <option value="none">{t("period.none")}</option>
      </select>
      <button className="btn" type="submit">
        {t("period.apply")}
      </button>
      {excelHref && (
        <a className="btn" href={excelHref}>
          {t("action.excel")}
        </a>
      )}
      <PrintButton label={t("action.print")} />
    </form>
  );
}
