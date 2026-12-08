/** Turns an uploaded file into a plain grid of cells, then finds the header row. */
import ExcelJS from "exceljs";
import { type Cell, cleanText, fold } from "./parse";
import { allSynonyms } from "./fields";
import { ALL_TEMPLATE_FIELDS } from "./templates";

export interface Sheet {
  headers: string[];
  /** Data rows, each with its 1-based row number in the file. */
  rows: { rowNo: number; cells: Cell[] }[];
  /** A currency stated above the table, e.g. a "Valuta | EUR" line. */
  defaultCurrency: string | null;
}

export class UnsupportedFileError extends Error {}

function flatten(v: ExcelJS.CellValue): Cell {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "number" || v instanceof Date) return v;
  if (typeof v === "boolean") return String(v);
  if (typeof v === "object") {
    if ("result" in v) return flatten(v.result as ExcelJS.CellValue);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("error" in v) return null;
  }
  return null;
}

export function parseCsv(text: string): Cell[][] {
  const firstLine = text.slice(0, text.indexOf("\n") >>> 0 || text.length);
  const delim = (firstLine.match(/;/g) ?? []).length > (firstLine.match(/,/g) ?? []).length ? ";" : firstLine.includes("\t") ? "\t" : ",";
  const grid: Cell[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      grid.push(row); row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); grid.push(row); }
  return grid.map((r) => r.map((c) => (c === "" ? null : c)));
}

/**
 * Old binary Excel files (.xls), read with SheetJS. Formulas, macros and HTML are not
 * evaluated or kept: only the stored cell values are taken. Date cells arrive as Excel
 * serial numbers, which the date parser understands.
 */
async function readXls(data: Uint8Array): Promise<Cell[][]> {
  // A real .xls is an OLE2 container. Anything else with that extension is refused rather than guessed at.
  const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (data.length < 512 || OLE2.some((b, i) => data[i] !== b)) {
    throw new UnsupportedFileError("This is not a valid .xls file. Open it in Excel, save it as .xlsx and upload again.");
  }
  const XLSX = await import("xlsx");
  let wb: import("xlsx").WorkBook;
  try {
    wb = XLSX.read(data, { type: "array", cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false, sheetRows: 20_000 });
  } catch {
    throw new UnsupportedFileError("The .xls file could not be read. Open it in Excel, save it as .xlsx and upload again.");
  }
  const name = wb.SheetNames.find((n) => wb.Sheets[n]?.["!ref"]);
  if (!name) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1, raw: true, defval: null, blankrows: true });
  return rows.map((row) =>
    (Array.isArray(row) ? row : []).map((v): Cell => (v == null || v === "" ? null : typeof v === "number" || typeof v === "string" ? v : v instanceof Date ? v : String(v))),
  );
}

export async function readGrid(fileName: string, data: Uint8Array): Promise<Cell[][]> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".txt")) return parseCsv(new TextDecoder("utf-8").decode(data));
  if (lower.endsWith(".xls")) return readXls(data);
  if (!lower.endsWith(".xlsx")) throw new UnsupportedFileError("Upload an .xlsx, .xls or .csv file.");
  const wb = new ExcelJS.Workbook();
  // biome-ignore lint: exceljs types expect a Node Buffer
  await wb.xlsx.load(data as any);
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
  if (!ws) return [];
  const grid: Cell[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const cells: Cell[] = [];
    for (let c = 1; c <= ws.actualColumnCount; c++) cells.push(flatten(row.getCell(c).value));
    grid[n - 1] = cells;
  });
  for (let i = 0; i < grid.length; i++) grid[i] ??= [];
  return grid;
}

const ALL_SYNONYMS = allSynonyms(ALL_TEMPLATE_FIELDS);

/** The header is the row, among the first 25, whose cells match the most known column names. */
export function toSheet(grid: Cell[][]): Sheet {
  let best = -1;
  let bestScore = 0;
  const head = grid.slice(0, 25);
  head.forEach((row, i) => {
    const texts = row.filter((c): c is string => typeof c === "string" && c.trim() !== "").map(fold);
    const score = texts.filter((t) => ALL_SYNONYMS.some((s) => t === s || t.startsWith(s))).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  // No recognisable names at all: take the first row that looks like a header.
  if (best < 0) best = head.findIndex((row) => row.filter((c) => typeof c === "string" && c.trim() !== "").length >= 3);
  if (best < 0) return { headers: [], rows: [], defaultCurrency: null };

  let defaultCurrency: string | null = null;
  for (const row of grid.slice(0, best)) {
    const i = row.findIndex((c) => typeof c === "string" && ["valuta", "moneda", "currency"].includes(fold(c)));
    const next = i >= 0 ? cleanText(row[i + 1] ?? null).toUpperCase() : "";
    if (/^[A-Z]{3}$/.test(next)) defaultCurrency = next;
  }
  const headers = (grid[best] ?? []).map((c) => cleanText(c));
  const rows = grid
    .slice(best + 1)
    .map((cells, i) => ({ rowNo: best + 2 + i, cells: headers.map((_, c) => cells[c] ?? null) }))
    .filter((r) => r.cells.some((c) => c != null && c !== ""));
  return { headers, rows, defaultCurrency };
}
