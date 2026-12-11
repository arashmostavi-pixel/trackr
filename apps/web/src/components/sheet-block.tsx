import { today } from "@trackr/domain";
import { date } from "@/lib/format";
import type { Locale } from "@/lib/i18n";

/** The title block for sheets that are always drawn at today's date: owner, sheet, date, and any extra cells. */
export function SheetBlock({ org, sheet, locale, extra }: { org: string; sheet: string; locale: Locale; extra?: { label: string; value: string }[] }) {
  const ro = locale === "ro";
  const cells = [
    { label: ro ? "Proprietar" : "Owner", value: org, wide: true },
    { label: ro ? "Planșa" : "Sheet", value: sheet, wide: true },
    ...(extra ?? []).map((e) => ({ ...e, wide: false })),
    { label: ro ? "La data" : "As of", value: date(today(), locale), wide: false },
  ];
  return (
    <div className="titleblock" role="group" aria-label={ro ? "Contextul paginii" : "Page context"}>
      {cells.map((c) => (
        <div key={c.label} className={c.wide ? "tb-cell tb-wide" : "tb-cell"}>
          <span className="tb-lab">{c.label}</span>
          <span className="tb-val">{c.value}</span>
        </div>
      ))}
    </div>
  );
}
