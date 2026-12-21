"use client";

import { RowLink } from "@/components/row-link";
import { useMemo, useState } from "react";

export interface PropertyLine {
  id: string;
  href: string;
  name: string;
  type: string;
  typeLabel: string;
  city: string;
  photo: string | null;
  state: "good" | "warn" | "bad" | null;
  /** Each figure as the text to show and the number to sort by (null sorts last). */
  cols: { text: string; sort: number | null; neg?: boolean; flag?: "bad" | "warn" }[];
}

export interface TableLabels {
  property: string; state: string; cols: string[];
  filter: string; allTypes: string; allCities: string; allStates: string;
  states: Record<"good" | "warn" | "bad", string>;
  /** Templates: "{n} of {total} properties", "Sort by {col}". */
  count: string;
  none: string; clear: string; sortBy: string;
  /** Written next to a figure shown in red, so the colour is never the only signal. */
  high: string;
  watch: string;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const RANK = { bad: 0, warn: 1, good: 2 } as const;

/** The property list: click a column heading to sort, narrow it by name, type, city or state. */
export function PropertiesTable({ rows, labels }: { rows: PropertyLine[]; labels: TableLabels }) {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [sort, setSort] = useState<{ col: number | "name" | "state"; dir: 1 | -1 }>({ col: "name", dir: 1 });

  const types = useMemo(() => [...new Map(rows.map((r) => [r.type, r.typeLabel])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [rows]);
  const cities = useMemo(() => [...new Set(rows.map((r) => r.city).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows]);

  const shown = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    const list = rows.filter((r) => (!type || r.type === type) && (!city || r.city === city) && (!state || r.state === state) && words.every((w) => fold(`${r.name} ${r.city} ${r.typeLabel}`).includes(w)));
    const key = (r: PropertyLine): number | string | null => (sort.col === "name" ? fold(r.name) : sort.col === "state" ? (r.state ? RANK[r.state] : null) : r.cols[sort.col]!.sort);
    return list.sort((a, b) => {
      const x = key(a), y = key(b);
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
      return (typeof x === "string" ? x.localeCompare(y as string) : x - (y as number)) * sort.dir;
    });
  }, [rows, q, type, city, state, sort]);

  const head = (col: number | "name" | "state", label: string, numeric: boolean) => {
    const on = sort.col === col;
    return (
      <th key={String(col)} className={numeric ? "num" : undefined} aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
        <button type="button" className="th-sort" title={labels.sortBy.replace("{col}", label)} onClick={() => setSort({ col, dir: on ? (sort.dir === 1 ? -1 : 1) : numeric ? -1 : 1 })}>
          {label}
          <span aria-hidden="true" className={on ? "arrow on" : "arrow"}>{on ? (sort.dir === 1 ? "▲" : "▼") : "▼"}</span>
        </button>
      </th>
    );
  };
  const filtered = Boolean(q || type || city || state);

  return (
    <section className="card" style={{ marginTop: 10 }}>
      <div className="filters noprint">
        <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={labels.filter} aria-label={labels.filter} />
        {types.length > 1 && (
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label={labels.allTypes}>
            <option value="">{labels.allTypes}</option>
            {types.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
        {cities.length > 1 && (
          <select value={city} onChange={(e) => setCity(e.target.value)} aria-label={labels.allCities}>
            <option value="">{labels.allCities}</option>
            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        )}
        <select value={state} onChange={(e) => setState(e.target.value)} aria-label={labels.allStates}>
          <option value="">{labels.allStates}</option>
          {(["bad", "warn", "good"] as const).map((s) => <option key={s} value={s}>{labels.states[s]}</option>)}
        </select>
        <span className="muted small" role="status">{labels.count.replace("{n}", String(shown.length)).replace("{total}", String(rows.length))}</span>
        {filtered && <button type="button" className="btn sm" onClick={() => { setQ(""); setType(""); setCity(""); setState(""); }}>{labels.clear}</button>}
      </div>
      <div className="scroll">
        <table className="tbl cards">
          <thead>
            <tr>
              {head("name", labels.property, false)}
              {labels.cols.map((c, i) => head(i, c, true))}
              {head("state", labels.state, false)}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>
                  <RowLink href={r.href} className="prop-cell">
                    {r.photo ? <img src={r.photo} alt="" loading="lazy" /> : <span className="ph" aria-hidden="true" />}
                    <span><b>{r.name}</b><small>{[r.typeLabel, r.city].filter(Boolean).join(", ")}</small></span>
                  </RowLink>
                </td>
                {r.cols.map((c, i) => <td key={i} className={c.neg ? "num neg" : "num"} data-label={labels.cols[i]}>{c.text}{c.flag && <span className={c.flag === "bad" ? "urgent" : "urgent warn"}>{c.flag === "bad" ? labels.high : labels.watch}</span>}</td>)}
                <td data-label={labels.state}>{r.state ? <span className={`badge ${r.state}`}>{labels.states[r.state]}</span> : <span className="muted">–</span>}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={labels.cols.length + 2} className="muted">{labels.none}</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
