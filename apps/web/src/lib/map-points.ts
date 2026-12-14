import type { Dashboard, RiskRow } from "@trackr/domain";
import type { MapLabels, MapPoint } from "@/components/property-map";
import { money, pct } from "./format";
import { type Locale, typeLabel } from "./i18n";
import type { PropertyPlace } from "./places";

/** Pins for the map: where each property is, its state (the worst sign on its risk row) and a few figures. */
export function mapPoints(places: PropertyPlace[], dash: Dashboard, risk: RiskRow[], locale: Locale, href: (id: string) => string): MapPoint[] {
  const ro = locale === "ro";
  const out: MapPoint[] = [];
  for (const pl of places) {
    const p = dash.properties.find((x) => x.id === pl.id);
    if (!pl.place || !p) continue;
    const row = risk.find((r) => r.id === pl.id);
    const k = p.kpis;
    const lines = [[typeLabel(locale, pl.type), pl.city].filter(Boolean).join(", ")];
    if (row) {
      lines.push(`${ro ? "Ocupare" : "Occupancy"} ${pct(k.occPhysical, locale)}`, `${ro ? "Chirie pe an" : "Rent a year"} ${money(k.passingRent, dash.currency, locale)}`);
      if (k.arrears.total > 0) lines.push(`${ro ? "Restanțe" : "Arrears"} ${money(k.arrears.total, dash.currency, locale)}`);
    } else if (k.gav != null) lines.push(`${ro ? "Valoare" : "Value"} ${money(k.gav, dash.currency, locale)}`);
    const state = !row ? "none" : row.bad > 0 ? "bad" : row.warn > 0 ? "warn" : "good";
    // The pin's colour is repeated in words on its card.
    if (state === "bad") lines.unshift(ro ? `Peste limita creditorului la ${row!.bad} ${row!.bad > 1 ? "teste" : "test"}` : `Over a lender's line on ${row!.bad} test${row!.bad > 1 ? "s" : ""}`);
    else if (state === "warn") lines.unshift(ro ? `${row!.warn} semne de revăzut` : `${row!.warn} sign${row!.warn > 1 ? "s" : ""} worth a review`);
    out.push({
      id: pl.id, name: pl.name, lat: pl.place.lat, lng: pl.place.lng, approximate: pl.place.approximate,
      state,
      lines, href: href(pl.id), photo: pl.coverId ? `/api/files/${pl.coverId}` : undefined,
    });
  }
  return out;
}

export function mapLabels(locale: Locale): MapLabels {
  const ro = locale === "ro";
  return {
    open: ro ? "Deschide proprietatea" : "Open the property",
    approximate: ro ? "Reper aproximativ: centrul orașului" : "Approximate pin: city centre",
    failed: ro ? "Harta nu a putut fi desenată pe acest dispozitiv. Lista de mai jos arată aceleași proprietăți." : "The map could not be drawn on this device. The list below shows the same properties.",
    outlineOnly: ro ? "Harta străzilor nu este disponibilă acum: se văd doar contururile județelor." : "The street map is not available right now: showing county outlines only.",
    mapOf: ro ? "Harta proprietăților" : "Map of the properties",
  };
}

export function MapLegendText(locale: Locale) {
  const ro = locale === "ro";
  return {
    good: ro ? "În linie" : "In line",
    warn: ro ? "De revăzut" : "Worth a review",
    bad: ro ? "Peste limita creditorului" : "Over a lender's line",
    none: ro ? "Dezvoltare sau teren" : "Development or land",
    approx: ro ? "Poziție aproximativă: centrul orașului" : "Approximate position: city centre",
  };
}
