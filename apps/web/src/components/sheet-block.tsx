import { today } from "@trackr/domain";
import { date } from "@/lib/format";
import type { Locale } from "@/lib/i18n";

/** A quiet context line for pages that are always stated at today's date: the date and any extra facts. */
export function SheetBlock({ locale, extra }: { org: string; sheet: string; locale: Locale; extra?: { label: string; value: string }[] }) {
  const ro = locale === "ro";
  const cells = [...(extra ?? []), { label: ro ? "La data" : "As of", value: date(today(), locale) }];
  return (
    <div className="titleblock" role="group" aria-label={ro ? "Contextul paginii" : "Page context"}>
      {cells.map((c) => (
        <div key={c.label} className="tb-cell">
          <span className="tb-lab">{c.label}</span>
          <span className="tb-val">{c.value}</span>
        </div>
      ))}
    </div>
  );
}
