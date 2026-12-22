/**
 * Import templates. Each one names its columns, validates rows without touching the
 * database, and applies them as an upsert: importing the same file twice changes nothing.
 * To add one: write a Template and add it to TEMPLATES.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, isNull, sql, gte, lte } from "drizzle-orm";
import { withoutDoubles } from "./bank-doubles";
import { schema, type Tx } from "@trackr/db";
import { type FieldDef, guessFields, type Mapping, missingFields, type Parsed, parseField } from "./fields";
import { type Cell, cleanText, fold } from "./parse";
import { applyRentRoll } from "./apply";
import { RESERVATION_DAYS, type SaleStage, type SaleUnitType, stageDates } from "./sale-stage";
import { FIELDS as RENT_ROLL_FIELDS, type RowIssue, validateRows } from "./rentroll";

const s = schema;

export type TemplateKey = "rent_roll" | "expenses" | "valuations" | "budgets" | "loans" | "loan_schedule" | "bank_statement" | "sales_inventory" | "property_risk" | "tenant_grades";

export interface ImportContext {
  defaultCurrency: string;
  /** The property chosen on the upload form: used when the file has no property column. */
  defaultPropertyId: string | null;
  properties: { id: string; name: string }[];
  loans: { id: string; name: string }[];
  /** The account chosen on the upload form, for bank statements. */
  defaultBankAccountId?: string | null;
  bankAccounts?: { id: string; iban: string; currency: string }[];
}

export interface ImportRow {
  rowNo: number;
  [key: string]: unknown;
}

export interface TemplateValidation {
  rows: ImportRow[];
  issues: RowIssue[];
  skipped: number;
}

export interface ApplyOutcome {
  created: number;
  updated: number;
  unchanged: number;
  failed: { rowNo: number; message: string }[];
  [extra: string]: number | { rowNo: number; message: string }[];
}

export interface Template {
  key: TemplateKey;
  label: { en: string; ro: string };
  description: { en: string; ro: string };
  fields: FieldDef[];
  /** Rent rolls always belong to one property chosen on the upload form. */
  needsProperty: boolean;
  /** Bank statements belong to one bank account chosen on the upload form. */
  needsBankAccount?: boolean;
  /** Columns of the preview table: row key and label. */
  preview: { key: string; label: { en: string; ro: string } }[];
  guess(headers: string[]): Mapping;
  missing(mapping: Mapping): string[];
  validate(sheet: SheetLike, mapping: Mapping, ctx: ImportContext): TemplateValidation;
  apply(tx: Tx, opts: { orgId: string; rows: ImportRow[]; asOf: string; ctx: ImportContext }): Promise<ApplyOutcome>;
}

interface SheetLike {
  headers: string[];
  rows: { rowNo: number; cells: Cell[] }[];
  defaultCurrency: string | null;
}

const L = (en: string, ro: string) => ({ en, ro });
const money = (n: number) => n.toFixed(2);
const numEq = (a: unknown, b: unknown) => (a == null && b == null) || (a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.005);
const monthEnd = (iso: string) => {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

function outcome(): ApplyOutcome {
  return { created: 0, updated: 0, unchanged: 0, failed: [] };
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  return (cause || msg).slice(0, 300);
}

// ---------- generic validation ----------

const PROPERTY_FIELD: FieldDef = {
  key: "property", required: false, label: L("Property", "Proprietate"),
  synonyms: ["proprietate", "imobil", "obiectiv", "cladire", "property", "building", "asset"], example: "Clădirea A",
  hint: L("Property name exactly as in Trackr. Leave the column out to use the property chosen on the upload form.", "Numele proprietății exact ca în Trackr. Fără această coloană se folosește proprietatea aleasă la încărcare."),
};
const CURRENCY_FIELD: FieldDef = { key: "currency", required: false, kind: "currency", label: L("Currency", "Valută"), synonyms: ["valuta", "moneda", "currency"], example: "EUR" };

function resolveProperty(values: Record<string, Parsed>, ctx: ImportContext): { id: string; name: string } | string {
  const name = values.property;
  if (typeof name === "string") {
    const hit = ctx.properties.find((p) => fold(p.name) === fold(name));
    return hit ?? `Property "${name}" does not exist. Create it first, or check the spelling.`;
  }
  const fallback = ctx.properties.find((p) => p.id === ctx.defaultPropertyId);
  return fallback ?? "No property: add a property column, or choose a property on the upload form.";
}

/**
 * Parses every mapped cell, checks required fields, then hands the values to `build`,
 * which returns a row or the reasons it cannot be used. Blank and total rows are skipped.
 */
function validateWith(
  sheet: SheetLike,
  mapping: Mapping,
  fields: FieldDef[],
  build: (values: Record<string, Parsed>, fail: (field: string | null, message: string) => void) => Omit<ImportRow, "rowNo"> | null,
): TemplateValidation {
  const rows: ImportRow[] = [];
  const issues: RowIssue[] = [];
  let skipped = 0;
  for (const r of sheet.rows) {
    const raw = Object.fromEntries(sheet.headers.map((h, i) => [h || `col ${i + 1}`, cleanText(r.cells[i] ?? null)]));
    const mappedCells = fields.filter((f) => mapping[f.key] != null).map((f) => r.cells[mapping[f.key]!] ?? null);
    const texts = mappedCells.map((c) => cleanText(c));
    if (texts.every((t) => t === "") || texts.some((t) => /^total\b/i.test(t))) {
      skipped += 1;
      continue;
    }
    const errors: RowIssue[] = [];
    const fail = (field: string | null, message: string) => {
      const col = field && mapping[field] != null ? (sheet.headers[mapping[field]!] ?? null) : null;
      errors.push({ rowNo: r.rowNo, column: col, severity: "error", code: "invalid", message, raw });
    };
    const values: Record<string, Parsed> = {};
    for (const f of fields) {
      if (mapping[f.key] == null) {
        values[f.key] = null;
        continue;
      }
      const cell = r.cells[mapping[f.key]!] ?? null;
      const v = parseField(f, cell);
      if (v === undefined) fail(f.key, `${f.label.en} "${cleanText(cell)}" cannot be read`);
      values[f.key] = v ?? null;
    }
    for (const f of fields) {
      if (f.required && values[f.key] == null && !errors.some((e) => e.column === sheet.headers[mapping[f.key] ?? -1])) fail(f.key, `${f.label.en} is missing`);
    }
    if (errors.length) {
      issues.push(...errors);
      continue;
    }
    const row = build(values, fail);
    if (errors.length || !row) {
      issues.push(...errors);
      continue;
    }
    rows.push({ rowNo: r.rowNo, ...row });
  }
  return { rows, issues, skipped };
}

function base(key: TemplateKey, label: Template["label"], description: Template["description"], fields: FieldDef[], preview: Template["preview"]) {
  return {
    key, label, description, fields, preview, needsProperty: false,
    guess: (headers: string[]) => guessFields(headers, fields),
    missing: (mapping: Mapping) => missingFields(mapping, fields),
  };
}

// ---------- P&L lines ----------

const INCOME_WORDS: Record<string, string[]> = {
  rental_income: ["venit chirii", "venituri chirii", "venituri din chirii", "chirie", "chirii", "rent", "rental income"],
  service_charge_income: ["venit taxe servicii", "venituri taxe servicii", "taxe servicii", "taxa servicii", "taxa de servicii", "service charge", "refacturare", "mentenanta refacturata"],
  other_income: ["alte venituri", "other income", "venituri", "income"],
};
const COST_WORDS: Record<string, string[]> = {
  utilities: ["utilitati", "utilities", "energie", "electricitate", "curent", "gaz", "apa", "water", "gas", "electricity", "energy"],
  maintenance: ["mentenanta", "intretinere", "reparatii", "maintenance", "repairs", "repair"],
  cleaning_security: ["curatenie", "paza", "securitate", "cleaning", "security"],
  property_management: ["administrare", "administrator", "property management", "management"],
  insurance: ["asigurare", "asigurari", "insurance"],
  property_tax: ["impozit", "impozite", "taxe locale", "taxa locala", "property tax", "local tax"],
  marketing_leasing: ["marketing", "publicitate", "comision", "comisioane", "brokeraj", "agent", "leasing"],
  other_opex: ["alte cheltuieli", "other opex", "other", "diverse", "altele", "cheltuieli"],
};
const ALL_LINES = { ...INCOME_WORDS, ...COST_WORDS };

/** The P&L line a free-text category most likely belongs to, among cost lines only. */
export function costLineOf(text: string): string {
  const f = fold(text);
  for (const [line, words] of Object.entries(COST_WORDS)) if (words.some((w) => f === w || f.startsWith(w) || f.includes(` ${w}`))) return line;
  return "other_opex";
}

// ---------- valuations ----------

const VALUATION_FIELDS: FieldDef[] = [
  PROPERTY_FIELD,
  { key: "valuationDate", required: true, kind: "date", label: L("Valuation date", "Data evaluării"), synonyms: ["data evaluarii", "data", "valuation date", "date"], example: "31.12.2026" },
  { key: "value", required: true, kind: "money", label: L("Value", "Valoare"), synonyms: ["valoare de piata", "valoare", "market value", "value"], example: 5000000 },
  CURRENCY_FIELD,
  { key: "kind", required: false, kind: "enum", label: L("Kind", "Tip"), synonyms: ["tip evaluare", "tip", "kind", "type"], options: { external: ["externa", "extern", "evaluator", "external"], internal: ["interna", "intern", "internal", "management"], acquisition: ["achizitie", "pret achizitie", "acquisition", "purchase"] }, example: "externa", hint: L("external, internal or acquisition. Empty: external.", "externă, internă sau achiziție. Gol: externă.") },
  { key: "valuer", required: false, label: L("Valuer", "Evaluator"), synonyms: ["evaluator", "firma evaluare", "valuer"], example: "Evaluator SRL" },
  { key: "method", required: false, label: L("Method", "Metodă"), synonyms: ["metoda", "method"], example: "venit" },
  { key: "capRate", required: false, kind: "pct", label: L("Yield / cap rate", "Randament / cap rate"), synonyms: ["cap rate", "randament", "yield"], example: "7.25%" },
];

const valuations: Template = {
  ...base("valuations", L("Valuations", "Evaluări"), L("One row per valuation: property, date, value.", "Un rând pentru fiecare evaluare: proprietate, dată, valoare."), VALUATION_FIELDS, [
    { key: "propertyName", label: L("Property", "Proprietate") },
    { key: "valuationDate", label: L("Date", "Data") },
    { key: "value", label: L("Value", "Valoare") },
    { key: "currency", label: L("Currency", "Valută") },
    { key: "kind", label: L("Kind", "Tip") },
  ]),
  validate(sheet, mapping, ctx) {
    return validateWith(sheet, mapping, VALUATION_FIELDS, (v, fail) => {
      const p = resolveProperty(v, ctx);
      if (typeof p === "string") return fail("property", p), null;
      if ((v.value as number) <= 0) return fail("value", "The value must be positive"), null;
      return {
        propertyId: p.id, propertyName: p.name, valuationDate: v.valuationDate, value: v.value, currency: v.currency ?? sheet.defaultCurrency ?? ctx.defaultCurrency,
        kind: v.kind ?? "external", valuer: v.valuer, method: v.method, capRate: v.capRate == null ? null : (v.capRate as number) / 100,
      };
    });
  },
  async apply(tx, { orgId, rows }) {
    const out = outcome();
    for (const r of rows) {
      try {
        const res = await tx.transaction(async (sp) => {
          const [hit] = await sp.select().from(s.valuation).where(and(eq(s.valuation.propertyId, r.propertyId as string), eq(s.valuation.valuationDate, r.valuationDate as string), eq(s.valuation.kind, r.kind as "external"), isNull(s.valuation.deletedAt)));
          const values = {
            value: money(r.value as number), currency: r.currency as string, valuer: (r.valuer as string | null) ?? null, method: (r.method as string | null) ?? null,
            capRate: r.capRate == null ? null : (r.capRate as number).toFixed(4),
          };
          if (!hit) {
            await sp.insert(s.valuation).values({ orgId, propertyId: r.propertyId as string, valuationDate: r.valuationDate as string, kind: r.kind as "external", ...values });
            return "created" as const;
          }
          if (numEq(hit.value, values.value) && hit.currency === values.currency && hit.valuer === values.valuer && hit.method === values.method && numEq(hit.capRate, values.capRate)) return "unchanged" as const;
          await sp.update(s.valuation).set(values).where(eq(s.valuation.id, hit.id));
          return "updated" as const;
        });
        out[res] = (out[res] as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    return out;
  },
};

// ---------- expenses ----------

const EXPENSE_FIELDS: FieldDef[] = [
  PROPERTY_FIELD,
  { key: "invoiceDate", required: true, kind: "date", label: L("Invoice date", "Data facturii"), synonyms: ["data facturii", "data factura", "data", "invoice date", "date"], example: "15.11.2026" },
  { key: "netAmount", required: true, kind: "money", label: L("Amount without VAT", "Valoare fără TVA"), synonyms: ["valoare fara tva", "suma fara tva", "baza impozabila", "net amount", "net", "valoare", "suma", "amount"], example: 1250.5 },
  { key: "vatAmount", required: false, kind: "money", label: L("VAT", "TVA"), synonyms: ["valoare tva", "tva", "vat amount", "vat"], example: 262.61 },
  CURRENCY_FIELD,
  { key: "category", required: true, label: L("Category", "Categorie"), synonyms: ["categorie cheltuiala", "categorie", "tip cheltuiala", "category", "account", "cont"], example: "Utilități", hint: L("Free text. A new category is created and placed on a P&L line by its name (utilities, maintenance, cleaning, management, insurance, property tax, marketing, other).", "Text liber. O categorie nouă este creată și încadrată pe o linie de P&L după nume (utilități, mentenanță, curățenie, administrare, asigurare, impozit, marketing, altele).") },
  { key: "supplier", required: false, label: L("Supplier", "Furnizor"), synonyms: ["furnizor", "supplier", "vendor", "denumire furnizor"], example: "Furnizor Energie SA" },
  { key: "supplierTaxId", required: false, kind: "taxId", label: L("Supplier tax ID", "CUI furnizor"), synonyms: ["cui furnizor", "cif furnizor", "supplier tax id", "cui", "cif"], example: "RO123456" },
  { key: "invoiceNo", required: false, label: L("Invoice number", "Număr factură"), synonyms: ["numar factura", "nr factura", "factura", "invoice number", "invoice no", "invoice"], example: "FE-1042" },
  { key: "serviceFrom", required: false, kind: "date", label: L("Service from", "Perioada de la"), synonyms: ["perioada de la", "de la", "service from", "period from"], example: "01.11.2026", hint: L("Empty: the invoice month.", "Gol: luna facturii.") },
  { key: "serviceTo", required: false, kind: "date", label: L("Service to", "Perioada până la"), synonyms: ["perioada pana la", "pana la", "service to", "period to"], example: "30.11.2026" },
  { key: "nature", required: false, kind: "enum", label: L("OPEX or CAPEX", "OPEX sau CAPEX"), synonyms: ["natura", "tip", "opex/capex", "nature"], options: { opex: ["opex", "operational", "exploatare"], capex: ["capex", "investitie", "investitii", "capital"] }, example: "opex", hint: L("Empty: OPEX.", "Gol: OPEX.") },
  { key: "recoverable", required: false, kind: "bool", label: L("Recoverable from tenants", "Recuperabil de la chiriași"), synonyms: ["recuperabil", "refacturabil", "recoverable"], example: "da", hint: L("Empty: the category's default.", "Gol: valoarea implicită a categoriei.") },
  { key: "dueDate", required: false, kind: "date", label: L("Due date", "Scadență"), synonyms: ["scadenta", "data scadenta", "due date"], example: "15.12.2026" },
  { key: "paidOn", required: false, kind: "date", label: L("Paid on", "Data plății"), synonyms: ["data platii", "platit la", "paid on", "payment date"], example: "" },
];

const RECOVERABLE_LINES = new Set(["utilities", "maintenance", "cleaning_security"]);

const expenses: Template = {
  ...base("expenses", L("Expenses", "Cheltuieli"), L("One row per invoice line: property, date, amount, category.", "Un rând pentru fiecare linie de factură: proprietate, dată, sumă, categorie."), EXPENSE_FIELDS, [
    { key: "propertyName", label: L("Property", "Proprietate") },
    { key: "invoiceDate", label: L("Date", "Data") },
    { key: "supplier", label: L("Supplier", "Furnizor") },
    { key: "category", label: L("Category", "Categorie") },
    { key: "netAmount", label: L("Net", "Fără TVA") },
    { key: "vatAmount", label: L("VAT", "TVA") },
    { key: "nature", label: L("Type", "Tip") },
  ]),
  validate(sheet, mapping, ctx) {
    return validateWith(sheet, mapping, EXPENSE_FIELDS, (v, fail) => {
      const p = resolveProperty(v, ctx);
      if (typeof p === "string") return fail("property", p), null;
      const serviceFrom = (v.serviceFrom as string | null) ?? `${(v.invoiceDate as string).slice(0, 7)}-01`;
      const serviceTo = (v.serviceTo as string | null) ?? monthEnd(serviceFrom);
      if (serviceTo < serviceFrom) return fail("serviceTo", "The service period ends before it starts"), null;
      return {
        propertyId: p.id, propertyName: p.name, invoiceDate: v.invoiceDate, netAmount: v.netAmount, vatAmount: v.vatAmount ?? 0,
        currency: v.currency ?? sheet.defaultCurrency ?? ctx.defaultCurrency, category: v.category, supplier: v.supplier, supplierTaxId: v.supplierTaxId,
        invoiceNo: v.invoiceNo, serviceFrom, serviceTo, nature: v.nature ?? "opex", recoverable: v.recoverable, dueDate: v.dueDate, paidOn: v.paidOn,
      };
    });
  },
  async apply(tx, { orgId, rows }) {
    const out = outcome();
    const categories = await tx.select().from(s.expenseCategory).where(isNull(s.expenseCategory.deletedAt));
    const suppliers = await tx.select().from(s.supplier).where(isNull(s.supplier.deletedAt));
    const created = { categories: 0, suppliers: 0 };
    for (const r of rows) {
      try {
        const res = await tx.transaction(async (sp) => {
          // category: by code or name, else created and placed on a P&L line by its name
          const catText = r.category as string;
          let cat = categories.find((c) => fold(c.code) === fold(catText) || fold(c.nameRo) === fold(catText) || fold(c.nameEn) === fold(catText));
          if (!cat) {
            const line = costLineOf(catText);
            let code = fold(catText).replace(/[^a-z0-9]+/g, "_").toUpperCase().slice(0, 24) || "CAT";
            while (categories.some((c) => c.code === code)) code = `${code.slice(0, 20)}_${categories.length}`;
            [cat] = await sp.insert(s.expenseCategory).values({ orgId, code, nameRo: catText, nameEn: catText, pnlLine: line as "other_opex", defaultRecoverable: RECOVERABLE_LINES.has(line) }).returning();
            categories.push(cat!);
            created.categories += 1;
          }
          // supplier: by tax ID, then by name; created when new
          let supplierId: string | null = null;
          const sName = r.supplier as string | null;
          const sTax = r.supplierTaxId as string | null;
          if (sName || sTax) {
            let sup = suppliers.find((x) => (sTax && x.taxId === sTax) || (sName && fold(x.name) === fold(sName)));
            if (!sup) {
              [sup] = await sp.insert(s.supplier).values({ orgId, name: sName ?? `CUI ${sTax}`, taxId: sTax }).returning();
              suppliers.push(sup!);
              created.suppliers += 1;
            }
            supplierId = sup!.id;
          }
          // a stable key: the same invoice line in the same file always lands on the same record
          const keyParts = r.invoiceNo
            ? [r.propertyId, sTax ?? fold(sName ?? ""), fold(r.invoiceNo as string), cat!.id]
            : [r.propertyId, sTax ?? fold(sName ?? ""), r.invoiceDate, cat!.id, money(r.netAmount as number), r.serviceFrom];
          const externalId = `xl:${createHash("sha1").update(keyParts.join("|")).digest("hex").slice(0, 24)}`;
          const values = {
            propertyId: r.propertyId as string, supplierId, categoryId: cat!.id, nature: r.nature as "opex",
            recoverable: (r.recoverable as boolean | null) ?? cat!.defaultRecoverable, invoiceNo: (r.invoiceNo as string | null) ?? null,
            invoiceDate: r.invoiceDate as string, serviceFrom: r.serviceFrom as string, serviceTo: r.serviceTo as string,
            netAmount: money(r.netAmount as number), vatAmount: money(r.vatAmount as number), currency: r.currency as string,
            dueDate: (r.dueDate as string | null) ?? null, paidOn: (r.paidOn as string | null) ?? null,
          };
          const [hit] = await sp.select().from(s.expense).where(and(eq(s.expense.source, "excel_import"), eq(s.expense.externalId, externalId)));
          if (!hit) {
            await sp.insert(s.expense).values({ orgId, source: "excel_import", externalId, ...values });
            return "created" as const;
          }
          const same = (Object.keys(values) as (keyof typeof values)[]).every((k) => (k === "netAmount" || k === "vatAmount" ? numEq(hit[k], values[k]) : hit[k] === values[k])) && !hit.deletedAt;
          if (same) return "unchanged" as const;
          await sp.update(s.expense).set({ ...values, deletedAt: null }).where(eq(s.expense.id, hit.id));
          return "updated" as const;
        });
        out[res] = (out[res] as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    out.categoriesCreated = created.categories;
    out.suppliersCreated = created.suppliers;
    return out;
  },
};

// ---------- budgets ----------

const BUDGET_FIELDS: FieldDef[] = [
  PROPERTY_FIELD,
  { key: "year", required: true, kind: "year", label: L("Year", "An"), synonyms: ["an", "anul", "year"], example: 2027 },
  { key: "month", required: true, kind: "month", label: L("Month", "Luna"), synonyms: ["luna", "month"], example: 1, hint: L("1-12, a month name, or 2027-03.", "1-12, numele lunii sau 2027-03.") },
  { key: "line", required: true, kind: "enum", label: L("Budget line", "Linie de buget"), synonyms: ["linie buget", "linie", "categorie", "line", "category", "account"], options: ALL_LINES, example: "Chirii", hint: L("Rent, service charges, other income, utilities, maintenance, cleaning and security, management, insurance, property tax, marketing, other costs.", "Chirii, taxe servicii, alte venituri, utilități, mentenanță, curățenie și pază, administrare, asigurare, impozit, marketing, alte cheltuieli.") },
  { key: "amount", required: true, kind: "money", label: L("Amount", "Sumă"), synonyms: ["suma", "valoare", "buget", "amount", "budget"], example: 85000 },
  CURRENCY_FIELD,
];

const budgets: Template = {
  ...base("budgets", L("Budgets", "Bugete"), L("One row per property, month and budget line. Costs as positive amounts.", "Un rând pentru fiecare proprietate, lună și linie de buget. Costurile ca sume pozitive."), BUDGET_FIELDS, [
    { key: "propertyName", label: L("Property", "Proprietate") },
    { key: "year", label: L("Year", "An") },
    { key: "month", label: L("Month", "Luna") },
    { key: "line", label: L("Line", "Linie") },
    { key: "amount", label: L("Amount", "Sumă") },
  ]),
  validate(sheet, mapping, ctx) {
    return validateWith(sheet, mapping, BUDGET_FIELDS, (v, fail) => {
      const p = resolveProperty(v, ctx);
      if (typeof p === "string") return fail("property", p), null;
      return { propertyId: p.id, propertyName: p.name, year: v.year, month: v.month, line: v.line, amount: Math.abs(v.amount as number), currency: v.currency ?? sheet.defaultCurrency ?? ctx.defaultCurrency };
    });
  },
  async apply(tx, { orgId, rows }) {
    const out = outcome();
    const budgetIds = new Map<string, string>();
    let budgetsCreated = 0;
    for (const r of rows) {
      try {
        const res = await tx.transaction(async (sp) => {
          const key = `${r.propertyId}|${r.year}`;
          let budgetId = budgetIds.get(key);
          if (!budgetId) {
            // Lines go into the latest approved budget of that year, or a new approved one.
            const [b] = await sp.select().from(s.budget)
              .where(and(eq(s.budget.propertyId, r.propertyId as string), eq(s.budget.year, r.year as number), eq(s.budget.status, "approved"), isNull(s.budget.deletedAt)))
              .orderBy(desc(s.budget.version)).limit(1);
            if (b) budgetId = b.id;
            else {
              const [any] = await sp.select({ v: s.budget.version }).from(s.budget).where(and(eq(s.budget.propertyId, r.propertyId as string), eq(s.budget.year, r.year as number))).orderBy(desc(s.budget.version)).limit(1);
              const [nb] = await sp.insert(s.budget).values({ orgId, propertyId: r.propertyId as string, year: r.year as number, version: (any?.v ?? 0) + 1, status: "approved" }).returning({ id: s.budget.id });
              budgetId = nb!.id;
              budgetsCreated += 1;
            }
            budgetIds.set(key, budgetId);
          }
          const where = and(eq(s.budgetLine.budgetId, budgetId), eq(s.budgetLine.pnlLine, r.line as "rental_income"), eq(s.budgetLine.month, r.month as number));
          const [hit] = await sp.select().from(s.budgetLine).where(where);
          const values = { amount: money(r.amount as number), currency: r.currency as string };
          if (!hit) {
            await sp.insert(s.budgetLine).values({ orgId, budgetId, pnlLine: r.line as "rental_income", month: r.month as number, ...values });
            return "created" as const;
          }
          if (numEq(hit.amount, values.amount) && hit.currency === values.currency && !hit.deletedAt) return "unchanged" as const;
          await sp.update(s.budgetLine).set({ ...values, deletedAt: null }).where(eq(s.budgetLine.id, hit.id));
          return "updated" as const;
        });
        out[res] = (out[res] as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    out.budgetsCreated = budgetsCreated;
    return out;
  },
};

// ---------- loans ----------

const LOAN_FIELDS: FieldDef[] = [
  { key: "name", required: true, label: L("Loan name", "Denumire credit"), synonyms: ["denumire credit", "credit", "facilitate", "loan name", "loan", "facility"], example: "Credit investiții 2024" },
  { key: "lender", required: true, label: L("Lender", "Bancă"), synonyms: ["banca", "creditor", "finantator", "lender", "bank"], example: "Banca Exemplu SA" },
  { key: "facility", required: true, kind: "money", label: L("Facility amount", "Valoare facilitate"), synonyms: ["valoare facilitate", "valoare credit", "suma credit", "plafon", "facility amount", "facility", "amount"], example: 3000000 },
  CURRENCY_FIELD,
  { key: "signedOn", required: false, kind: "date", label: L("Signed on", "Data semnării"), synonyms: ["data semnarii", "data contract", "signed on", "signing date"], example: "15.03.2024" },
  { key: "maturity", required: true, kind: "date", label: L("Maturity", "Scadență finală"), synonyms: ["scadenta finala", "scadenta", "maturitate", "maturity date", "maturity"], example: "15.03.2031" },
  { key: "rateType", required: false, kind: "enum", label: L("Rate type", "Tip dobândă"), synonyms: ["tip dobanda", "rate type"], options: { fixed: ["fixa", "fix", "fixed"], floating: ["variabila", "variabil", "floating", "variable"] }, example: "variabilă", hint: L("Empty: floating if a margin is given, else fixed.", "Gol: variabilă dacă există marjă, altfel fixă.") },
  { key: "referenceRate", required: false, label: L("Reference rate", "Indice de referință"), synonyms: ["indice de referinta", "indice", "reference rate", "benchmark"], example: "EURIBOR 3M" },
  { key: "marginPct", required: false, kind: "pct", label: L("Margin", "Marjă"), synonyms: ["marja", "margin", "spread"], example: "2.75%" },
  { key: "fixedRatePct", required: false, kind: "pct", label: L("Fixed rate", "Dobândă fixă"), synonyms: ["dobanda fixa", "rata fixa", "fixed rate", "interest rate", "dobanda"], example: "" },
  { key: "amortisation", required: false, kind: "enum", label: L("Repayment", "Rambursare"), synonyms: ["rambursare", "amortizare", "amortisation", "amortization", "repayment"], options: { linear: ["liniara", "linear", "rate egale de principal"], annuity: ["anuitati", "anuitate", "annuity", "rate egale"], bullet: ["bullet", "la scadenta", "integral la scadenta", "balloon"], custom: ["custom", "personalizat", "grafic"] }, example: "liniară" },
  { key: "properties", required: false, label: L("Secured properties", "Proprietăți ipotecate"), synonyms: ["proprietati ipotecate", "garantii", "ipoteca", "proprietati", "secured properties", "security", "properties"], example: "Clădirea A; Clădirea B", hint: L("Property names separated by ; or ,", "Nume de proprietăți separate prin ; sau ,") },
  { key: "ltvMax", required: false, kind: "pct", label: L("Maximum LTV covenant", "Covenant LTV maxim"), synonyms: ["ltv maxim", "covenant ltv", "ltv max", "ltv"], example: "60%" },
  { key: "dscrMin", required: false, kind: "number", label: L("Minimum DSCR covenant", "Covenant DSCR minim"), synonyms: ["dscr minim", "covenant dscr", "dscr min", "dscr"], example: 1.25 },
  { key: "icrMin", required: false, kind: "number", label: L("Minimum ICR covenant", "Covenant ICR minim"), synonyms: ["icr minim", "covenant icr", "icr min", "icr"], example: "" },
  { key: "hedgedPct", required: false, kind: "pct", label: L("Share hedged", "Procent acoperit"), synonyms: ["procent acoperit", "acoperire dobanda", "hedged", "hedge %", "hedged share"], example: "75%", hint: L("Share of a floating loan covered by a swap or cap.", "Partea dintr-un credit variabil acoperită printr-un swap sau cap.") },
  { key: "hedgeKind", required: false, kind: "enum", label: L("Hedge type", "Tip acoperire"), synonyms: ["tip acoperire", "instrument acoperire", "hedge type", "hedge"], options: { swap: ["swap", "irs"], cap: ["cap", "plafon dobanda"], none: ["nu", "fara", "none", "no"] }, example: "swap" },
  { key: "hedgeEndsOn", required: false, kind: "date", label: L("Hedge end date", "Data finală a acoperirii"), synonyms: ["data finala acoperire", "scadenta acoperire", "hedge end", "hedge maturity"], example: "15.03.2029" },
];

const loans: Template = {
  ...base("loans", L("Loans", "Credite"), L("One row per loan, with its security and covenants. The repayment schedule is a separate import.", "Un rând pentru fiecare credit, cu garanțiile și covenants. Graficul de rambursare este un import separat."), LOAN_FIELDS, [
    { key: "name", label: L("Loan", "Credit") },
    { key: "lender", label: L("Lender", "Bancă") },
    { key: "facility", label: L("Facility", "Facilitate") },
    { key: "maturity", label: L("Maturity", "Scadență") },
    { key: "propertyNames", label: L("Security", "Garanții") },
    { key: "covenantText", label: L("Covenants", "Covenants") },
  ]),
  validate(sheet, mapping, ctx) {
    return validateWith(sheet, mapping, LOAN_FIELDS, (v, fail) => {
      const names = typeof v.properties === "string" ? v.properties.split(/[;,\n]/).map((x) => x.trim()).filter(Boolean) : [];
      const ids: string[] = [];
      for (const n of names) {
        const hit = ctx.properties.find((p) => fold(p.name) === fold(n));
        if (!hit) return fail("properties", `Property "${n}" does not exist. Create it first, or check the spelling.`), null;
        ids.push(hit.id);
      }
      if ((v.facility as number) <= 0) return fail("facility", "The facility amount must be positive"), null;
      const rateType = (v.rateType as string | null) ?? (v.marginPct != null ? "floating" : "fixed");
      const cov = [v.ltvMax != null && `LTV ≤ ${v.ltvMax}%`, v.dscrMin != null && `DSCR ≥ ${v.dscrMin}`, v.icrMin != null && `ICR ≥ ${v.icrMin}`].filter(Boolean).join(", ");
      return {
        name: v.name, lender: v.lender, facility: v.facility, currency: v.currency ?? sheet.defaultCurrency ?? ctx.defaultCurrency, signedOn: v.signedOn, maturity: v.maturity,
        rateType, referenceRate: v.referenceRate, marginPct: v.marginPct, fixedRatePct: v.fixedRatePct, amortisation: v.amortisation ?? "linear",
        propertyIds: ids, propertyNames: names.join(", "), ltvMax: v.ltvMax, dscrMin: v.dscrMin, icrMin: v.icrMin, covenantText: cov,
        hedgedPct: v.hedgedPct == null ? null : Math.min(100, Math.max(0, v.hedgedPct as number)), hedgeKind: v.hedgeKind ?? null, hedgeEndsOn: v.hedgeEndsOn ?? null,
      };
    });
  },
  async apply(tx, { orgId, rows }) {
    const out = outcome();
    const existing = await tx.select().from(s.loan).where(isNull(s.loan.deletedAt));
    for (const r of rows) {
      try {
        const res = await tx.transaction(async (sp) => {
          const values = {
            lender: r.lender as string, facilityAmount: money(r.facility as number), currency: r.currency as string, signedOn: (r.signedOn as string | null) ?? null,
            maturityDate: r.maturity as string, rateType: r.rateType as "fixed", referenceRate: (r.referenceRate as string | null) ?? null,
            marginPct: r.marginPct == null ? null : (r.marginPct as number).toFixed(4), fixedRatePct: r.fixedRatePct == null ? null : (r.fixedRatePct as number).toFixed(4),
            amortisationType: r.amortisation as "linear",
            ...(r.hedgedPct != null ? { hedgedPct: (r.hedgedPct as number).toFixed(2) } : {}),
            ...(r.hedgeKind != null ? { hedgeKind: r.hedgeKind as "swap" } : {}),
            ...(r.hedgeEndsOn != null ? { hedgeEndsOn: r.hedgeEndsOn as string } : {}),
          };
          let loan = existing.find((l) => fold(l.name) === fold(r.name as string));
          let result: "created" | "updated" | "unchanged" = "unchanged";
          if (!loan) {
            [loan] = await sp.insert(s.loan).values({ orgId, name: r.name as string, ...values }).returning();
            existing.push(loan!);
            result = "created";
          } else {
            const same = loan.lender === values.lender && numEq(loan.facilityAmount, values.facilityAmount) && loan.currency === values.currency && loan.signedOn === values.signedOn
              && loan.maturityDate === values.maturityDate && loan.rateType === values.rateType && loan.referenceRate === values.referenceRate
              && numEq(loan.marginPct, values.marginPct) && numEq(loan.fixedRatePct, values.fixedRatePct) && loan.amortisationType === values.amortisationType
              && (values.hedgedPct === undefined || numEq(loan.hedgedPct, values.hedgedPct)) && (values.hedgeKind === undefined || loan.hedgeKind === values.hedgeKind)
              && (values.hedgeEndsOn === undefined || loan.hedgeEndsOn === values.hedgeEndsOn);
            if (!same) {
              await sp.update(s.loan).set(values).where(eq(s.loan.id, loan.id));
              result = "updated";
            }
          }
          // security: add properties that are listed and not yet linked; never unlink silently
          const links = await sp.select().from(s.loanProperty).where(and(eq(s.loanProperty.loanId, loan!.id), isNull(s.loanProperty.deletedAt)));
          for (const pid of r.propertyIds as string[]) {
            if (links.some((l) => l.propertyId === pid)) continue;
            await sp.insert(s.loanProperty).values({ orgId, loanId: loan!.id, propertyId: pid });
            if (result === "unchanged") result = "updated";
          }
          // covenants: one per kind
          const covs = await sp.select().from(s.loanCovenant).where(and(eq(s.loanCovenant.loanId, loan!.id), isNull(s.loanCovenant.deletedAt)));
          const wanted: { kind: "ltv" | "dscr" | "icr"; operator: "max" | "min"; threshold: number | null }[] = [
            { kind: "ltv", operator: "max", threshold: r.ltvMax == null ? null : (r.ltvMax as number) / 100 },
            { kind: "dscr", operator: "min", threshold: (r.dscrMin as number | null) ?? null },
            { kind: "icr", operator: "min", threshold: (r.icrMin as number | null) ?? null },
          ];
          for (const w of wanted) {
            if (w.threshold == null) continue;
            const hit = covs.find((c) => c.kind === w.kind);
            if (!hit) {
              await sp.insert(s.loanCovenant).values({ orgId, loanId: loan!.id, kind: w.kind, operator: w.operator, threshold: w.threshold.toFixed(4) });
              if (result === "unchanged") result = "updated";
            } else if (!numEq(hit.threshold, w.threshold.toFixed(4))) {
              await sp.update(s.loanCovenant).set({ threshold: w.threshold.toFixed(4), operator: w.operator }).where(eq(s.loanCovenant.id, hit.id));
              if (result === "unchanged") result = "updated";
            }
          }
          return result;
        });
        out[res] = (out[res] as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    return out;
  },
};

// ---------- loan schedule ----------

const SCHEDULE_FIELDS: FieldDef[] = [
  { key: "loan", required: true, label: L("Loan name", "Denumire credit"), synonyms: ["denumire credit", "credit", "loan name", "loan", "facility"], example: "Credit investiții 2024", hint: L("Exactly as in Trackr: import the loans first.", "Exact ca în Trackr: importă întâi creditele.") },
  { key: "date", required: true, kind: "date", label: L("Payment date", "Data plății"), synonyms: ["data platii", "data scadenta", "scadenta", "data", "payment date", "date"], example: "15.04.2027" },
  { key: "principal", required: false, kind: "money", label: L("Principal", "Principal"), synonyms: ["principal", "rata principal", "capital"], example: 25000 },
  { key: "interest", required: false, kind: "money", label: L("Interest", "Dobândă"), synonyms: ["dobanda", "interest"], example: 9800 },
  { key: "fees", required: false, kind: "money", label: L("Fees", "Comisioane"), synonyms: ["comisioane", "comision", "fees", "fee"], example: 0 },
  { key: "balance", required: true, kind: "money", label: L("Balance after payment", "Sold după plată"), synonyms: ["sold dupa plata", "sold ramas", "sold", "balance after payment", "closing balance", "balance", "outstanding"], example: 2675000 },
  { key: "kind", required: false, kind: "enum", label: L("Scheduled or actual", "Planificat sau efectiv"), synonyms: ["tip", "kind"], options: { scheduled: ["planificat", "programat", "grafic", "scheduled", "plan"], actual: ["efectiv", "platit", "real", "actual", "paid"] }, example: "planificat", hint: L("Empty: scheduled.", "Gol: planificat.") },
];

const loanSchedule: Template = {
  ...base("loan_schedule", L("Loan repayment schedule", "Grafic de rambursare"), L("One row per payment date of a loan already in Trackr.", "Un rând pentru fiecare dată de plată a unui credit existent în Trackr."), SCHEDULE_FIELDS, [
    { key: "loanName", label: L("Loan", "Credit") },
    { key: "date", label: L("Date", "Data") },
    { key: "principal", label: L("Principal", "Principal") },
    { key: "interest", label: L("Interest", "Dobândă") },
    { key: "balance", label: L("Balance", "Sold") },
  ]),
  validate(sheet, mapping, ctx) {
    return validateWith(sheet, mapping, SCHEDULE_FIELDS, (v, fail) => {
      const loan = ctx.loans.find((l) => fold(l.name) === fold(v.loan as string));
      if (!loan) return fail("loan", `Loan "${v.loan}" does not exist. Import or add the loan first.`), null;
      return { loanId: loan.id, loanName: loan.name, date: v.date, principal: v.principal ?? 0, interest: v.interest ?? 0, fees: v.fees ?? 0, balance: v.balance, kind: v.kind ?? "scheduled" };
    });
  },
  async apply(tx, { orgId, rows }) {
    const out = outcome();
    for (const r of rows) {
      try {
        const res = await tx.transaction(async (sp) => {
          const where = and(eq(s.loanScheduleLine.loanId, r.loanId as string), eq(s.loanScheduleLine.date, r.date as string), eq(s.loanScheduleLine.kind, r.kind as "scheduled"), isNull(s.loanScheduleLine.deletedAt));
          const [hit] = await sp.select().from(s.loanScheduleLine).where(where);
          const values = { principal: money(r.principal as number), interest: money(r.interest as number), fees: money(r.fees as number), closingBalance: money(r.balance as number) };
          if (!hit) {
            await sp.insert(s.loanScheduleLine).values({ orgId, loanId: r.loanId as string, date: r.date as string, kind: r.kind as "scheduled", ...values });
            return "created" as const;
          }
          if (numEq(hit.principal, values.principal) && numEq(hit.interest, values.interest) && numEq(hit.fees, values.fees) && numEq(hit.closingBalance, values.closingBalance)) return "unchanged" as const;
          await sp.update(s.loanScheduleLine).set(values).where(eq(s.loanScheduleLine.id, hit.id));
          return "updated" as const;
        });
        out[res] = (out[res] as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    return out;
  },
};

// ---------- rent roll (wraps the dedicated rent-roll code) ----------

const rentRoll: Template = {
  key: "rent_roll",
  label: L("Rent roll", "Situația chiriilor"),
  description: L("One row per let space of one property. Rows named Vacant or Liber are empty units.", "Un rând pentru fiecare spațiu închiriat al unei proprietăți. Rândurile cu Liber sau Vacant sunt unități libere."),
  fields: RENT_ROLL_FIELDS,
  needsProperty: true,
  preview: [
    { key: "tenantName", label: L("Tenant", "Chiriaș") },
    { key: "taxId", label: L("Tax ID", "CUI") },
    { key: "unitCode", label: L("Unit", "Unitate") },
    { key: "area", label: L("Area (sqm)", "Suprafață (mp)") },
    { key: "rent", label: L("Rent / month", "Chirie / lună") },
    { key: "serviceCharge", label: L("Service charge", "Mentenanță") },
    { key: "vatPct", label: L("VAT %", "TVA %") },
    { key: "start", label: L("Start", "Început") },
    { key: "end", label: L("End", "Sfârșit") },
  ],
  guess: (headers) => guessFields(headers, RENT_ROLL_FIELDS),
  missing: (mapping) => {
    const out = missingFields(mapping, RENT_ROLL_FIELDS);
    if (mapping.period == null && mapping.end == null) out.push("end");
    return out;
  },
  validate(sheet, mapping, ctx) {
    const v = validateRows(sheet, mapping, { defaultCurrency: ctx.defaultCurrency });
    return { ...v, rows: v.rows as unknown as ImportRow[] };
  },
  async apply(tx, { orgId, rows, asOf, ctx }) {
    if (!ctx.defaultPropertyId) throw new Error("A rent roll needs a property");
    const r = await applyRentRoll(tx, { orgId, propertyId: ctx.defaultPropertyId, rows: rows as never, asOf });
    return { ...r };
  },
};

// ---------- bank statement ----------

const STATEMENT_FIELDS: FieldDef[] = [
  { key: "bookedOn", required: true, kind: "date", label: L("Date", "Data"), synonyms: ["data tranzactie", "data tranzactiei", "data inregistrare", "data operatiunii", "data contabila", "booking date", "transaction date", "data", "date"], example: "12.12.2026" },
  { key: "amount", required: false, kind: "money", label: L("Amount (+ in, - out)", "Sumă (+ încasare, - plată)"), synonyms: ["suma tranzactie", "suma", "valoare", "amount"], example: "", hint: L("One signed column, or use Money in and Money out.", "O singură coloană cu semn, sau Încasări și Plăți.") },
  { key: "credit", required: false, kind: "money", label: L("Money in", "Încasări, credit"), synonyms: ["suma credit", "credit", "incasari", "intrari", "money in", "paid in"], example: 11900 },
  { key: "debit", required: false, kind: "money", label: L("Money out", "Plăți, debit"), synonyms: ["suma debit", "debit", "plati", "iesiri", "money out", "paid out"], example: "" },
  CURRENCY_FIELD,
  { key: "counterpartyName", required: false, label: L("From / to", "Ordonator / beneficiar"), synonyms: ["nume ordonator", "ordonator", "beneficiar", "nume partener", "partener", "contrapartida", "counterparty", "payer", "name"], example: "ALFA FARM SRL" },
  { key: "counterpartyIban", required: false, label: L("Their IBAN", "Cont ordonator / beneficiar"), synonyms: ["cont ordonator", "cont beneficiar", "cont partener", "iban partener", "counterparty iban", "counterparty account"], example: "RO49AAAA1B31007593840000" },
  { key: "reference", required: false, label: L("Details", "Detalii"), synonyms: ["detalii tranzactie", "detalii", "descriere", "explicatie", "explicatii", "referinta", "description", "details", "reference", "narrative"], example: "Chirie decembrie 2026" },
];

const statementKey = (accountId: string, v: Record<string, unknown>) =>
  [accountId, v.bookedOn, Number(v.amount).toFixed(2), fold(String(v.reference ?? "")), fold(String(v.counterpartyName ?? "")), String(v.counterpartyIban ?? "")].join("|");

const bankStatement: Template = {
  ...base("bank_statement", L("Bank statement", "Extras de cont"), L("The statement exported from internet banking: one row per transaction.", "Extrasul exportat din internet banking: un rând pentru fiecare tranzacție."), STATEMENT_FIELDS, [
    { key: "bookedOn", label: L("Date", "Data") },
    { key: "amount", label: L("Amount", "Sumă") },
    { key: "currency", label: L("Currency", "Valută") },
    { key: "counterpartyName", label: L("From / to", "Ordonator / beneficiar") },
    { key: "reference", label: L("Details", "Detalii") },
  ]),
  needsBankAccount: true,
  missing: (mapping) => {
    const out = missingFields(mapping, STATEMENT_FIELDS);
    if (mapping.amount == null && mapping.credit == null && mapping.debit == null) out.push("amount");
    return out;
  },
  validate(sheet, mapping, ctx) {
    const account = ctx.bankAccounts?.find((a) => a.id === ctx.defaultBankAccountId);
    const seen = new Map<string, number>();
    return validateWith(sheet, mapping, STATEMENT_FIELDS, (v, fail) => {
      if (!account) return fail(null, "Choose the bank account this statement belongs to."), null;
      const amount = v.amount != null ? (v.amount as number) : ((v.credit as number | null) ?? 0) - Math.abs((v.debit as number | null) ?? 0);
      if (!amount) return fail(mapping.amount != null ? "amount" : "credit", "The row has no amount"), null;
      const row = {
        accountId: account.id, bookedOn: v.bookedOn, amount: Math.round(amount * 100) / 100, currency: v.currency ?? account.currency,
        counterpartyName: v.counterpartyName, counterpartyIban: typeof v.counterpartyIban === "string" ? v.counterpartyIban.replace(/\s+/g, "").toUpperCase() : null,
        reference: v.reference,
      };
      // Two identical lines in one statement are two transactions; number them so both are kept.
      const key = statementKey(account.id, row);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { ...row, externalId: `st:${createHash("sha1").update(`${key}|${n}`).digest("hex").slice(0, 32)}` };
    });
  },
  async apply(tx, { orgId, rows }) {
    const out = outcome();
    // An account with a live bank feed already has these lines under the bank's own ids.
    const accountId = rows[0]?.accountId as string | undefined;
    const days = rows.map((r) => r.bookedOn as string).sort();
    const stored = accountId
      ? (await tx.select({ externalId: s.bankTransaction.externalId, bookedOn: s.bankTransaction.bookedOn, amount: s.bankTransaction.amount }).from(s.bankTransaction)
          .where(and(eq(s.bankTransaction.bankAccountId, accountId), gte(s.bankTransaction.bookedOn, days[0]!), lte(s.bankTransaction.bookedOn, days.at(-1)!)))).map((r) => ({ ...r, amount: Number(r.amount) }))
      : [];
    const fresh = withoutDoubles(rows as unknown as { externalId: string; bookedOn: string; amount: number }[], stored) as unknown as typeof rows;
    out.unchanged += rows.length - fresh.length;
    for (let i = 0; i < fresh.length; i += 500) {
      const chunk = fresh.slice(i, i + 500);
      const inserted = await tx
        .insert(s.bankTransaction)
        .values(chunk.map((r) => ({
          orgId, bankAccountId: r.accountId as string, externalId: r.externalId as string, bookedOn: r.bookedOn as string, amount: money(r.amount as number),
          currency: r.currency as string, counterpartyName: (r.counterpartyName as string | null) ?? null, counterpartyIban: (r.counterpartyIban as string | null) ?? null,
          reference: (r.reference as string | null) ?? null,
        })))
        .onConflictDoNothing()
        .returning({ id: s.bankTransaction.id });
      out.created += inserted.length;
      out.unchanged += chunk.length - inserted.length;
    }
    return out;
  },
};

// ---------- units for sale (development) ----------

const SALE_STAGE_WORDS: Record<string, string[]> = {
  available: ["disponibil", "disponibila", "liber", "libera", "de vanzare", "in stoc", "available", "for sale", "free"],
  reserved: ["rezervat", "rezervata", "rezervare", "reserved", "hold", "on hold"],
  pre_contract: ["antecontract", "precontract", "promisiune", "promisiune vanzare", "pre contract", "pre-contract", "promissory", "under contract"],
  sold: ["vandut", "vanduta", "vandute", "sold", "contract final", "semnat", "finalizat"],
  withdrawn: ["mutat la inchiriere", "moved to rentals", "inchiriat", "retras", "withdrawn"],
};
const SALE_TYPE_WORDS: Record<string, string[]> = {
  apartment: ["apartament", "ap", "garsoniera", "studio", "penthouse", "apartment", "flat"],
  house: ["casa", "vila", "duplex", "house", "townhouse"],
  commercial: ["spatiu comercial", "comercial", "retail", "birou", "commercial", "shop", "office"],
  parking: ["parcare", "loc parcare", "loc de parcare", "garaj", "parking", "garage"],
  storage: ["boxa", "depozitare", "storage"],
  land_plot: ["teren", "lot", "parcela", "plot", "land"],
  other: ["altul", "alta", "other"],
};

const INVENTORY_FIELDS: FieldDef[] = [
  { key: "unit", required: true, label: L("Unit", "Unitate"), synonyms: ["unitate", "nr apartament", "numar apartament", "apartament nr", "nr ap", "ap nr", "cod unitate", "cod", "unit", "unit no", "lot"], example: "A1.03" },
  { key: "unitType", required: false, kind: "enum", options: SALE_TYPE_WORDS, label: L("Type", "Tip"), synonyms: ["tip unitate", "tip", "destinatie", "type"], example: "apartament", hint: L("apartment, house, commercial, parking, storage or plot. Empty: apartment.", "apartament, casă, comercial, parcare, boxă sau teren. Gol: apartament.") },
  { key: "building", required: false, label: L("Building", "Bloc / corp"), synonyms: ["bloc", "corp", "scara", "tronson", "building", "block"], example: "A" },
  { key: "floor", required: false, label: L("Floor", "Etaj"), synonyms: ["etaj", "nivel", "floor", "level"], example: "3" },
  { key: "rooms", required: false, kind: "number", label: L("Rooms", "Camere"), synonyms: ["nr camere", "numar camere", "camere", "rooms", "bedrooms"], example: 2 },
  { key: "areaSqm", required: false, kind: "number", label: L("Usable area (sqm)", "Suprafață utilă (mp)"), synonyms: ["suprafata utila", "sup utila", "su", "mp utili", "suprafata", "suprafata mp", "usable area", "area", "sqm", "net area"], example: 58.4 },
  { key: "outdoorSqm", required: false, kind: "number", label: L("Balcony / terrace (sqm)", "Balcon / terasă (mp)"), synonyms: ["balcon", "balcoane", "terasa", "gradina", "suprafata balcon", "suprafata terasa", "outdoor", "balcony", "terrace"], example: 6.2 },
  { key: "agreedPrice", required: false, kind: "money", label: L("Sale price", "Preț vânzare"), synonyms: ["pret vanzare", "pret agreat", "pret negociat", "pret contract", "pret final", "sale price", "agreed price", "sold price"], example: "", hint: L("Excluding VAT. For reserved or sold units; empty means the list price.", "Fără TVA. Pentru unitățile rezervate sau vândute; gol înseamnă prețul de listă.") },
  { key: "listPrice", required: true, kind: "money", label: L("List price without VAT", "Preț listă fără TVA"), synonyms: ["pret lista", "pret de lista", "pret fara tva", "pret", "list price", "asking price", "price"], example: 145000 },
  CURRENCY_FIELD,
  { key: "vatPct", required: false, kind: "pct", label: L("VAT %", "Cotă TVA %"), synonyms: ["cota tva", "tva", "vat", "vat rate"], example: 21, hint: L("Empty: the organization's default (21%).", "Gol: cota implicită a organizației (21%).") },
  { key: "status", required: false, kind: "enum", options: SALE_STAGE_WORDS, label: L("Status", "Status"), synonyms: ["status", "stare", "disponibilitate", "situatie", "availability"], example: "disponibil", hint: L("available, reserved, pre-contract or sold. Empty: kept as it is in Trackr (new units: available).", "disponibil, rezervat, antecontract sau vândut. Gol: rămâne cum e în Trackr (unități noi: disponibil).") },
  { key: "buyer", required: false, label: L("Buyer", "Cumpărător"), synonyms: ["cumparator", "client", "nume client", "buyer", "purchaser"], example: "", hint: L("Name only. Personal ID numbers (CNP) are removed.", "Doar numele. CNP-urile sunt eliminate.") },
  { key: "signedOn", required: false, kind: "date", label: L("Contract date", "Data contractului"), synonyms: ["data vanzarii", "data contract", "data contractului", "data semnarii", "data antecontract", "sold on", "contract date"], example: "" },
  { key: "collected", required: false, kind: "money", label: L("Collected so far", "Încasat până acum"), synonyms: ["incasat", "sume incasate", "avans incasat", "platit", "collected", "paid"], example: "" },
];

const saleKey = (s: string) => fold(s).replace(/\s+/g, "");

const salesInventory: Template = {
  ...base("sales_inventory", L("Units for sale", "Unități de vânzare"), L("The development's price list: one row per apartment, house, parking space or storage room.", "Lista de prețuri a proiectului: un rând pentru fiecare apartament, casă, loc de parcare sau boxă."), INVENTORY_FIELDS, [
    { key: "unit", label: L("Unit", "Unitate") },
    { key: "unitType", label: L("Type", "Tip") },
    { key: "areaSqm", label: L("Sqm", "Mp") },
    { key: "listPrice", label: L("List price", "Preț listă") },
    { key: "status", label: L("Status", "Status") },
  ]),
  needsProperty: true,
  validate(sheet, mapping, ctx) {
    const seen = new Set<string>();
    return validateWith(sheet, mapping, INVENTORY_FIELDS, (v, fail) => {
      if (!ctx.defaultPropertyId) return fail(null, "Choose the development on the upload form."), null;
      const unit = String(v.unit).trim();
      if (seen.has(saleKey(unit))) return fail("unit", `Unit ${unit} appears twice in the file`), null;
      seen.add(saleKey(unit));
      if ((v.listPrice as number) <= 0) return fail("listPrice", "The list price must be above zero"), null;
      const buyer = typeof v.buyer === "string" ? v.buyer.replace(/\b[1-9]\d{12}\b/g, "").replace(/\s+/g, " ").trim() || null : null;
      return {
        propertyId: ctx.defaultPropertyId, unit, unitType: v.unitType, building: v.building, floor: v.floor == null ? null : String(v.floor),
        rooms: v.rooms == null ? null : Math.round(v.rooms as number), areaSqm: v.areaSqm, outdoorSqm: v.outdoorSqm, listPrice: v.listPrice, agreedPrice: v.agreedPrice,
        currency: v.currency ?? ctx.defaultCurrency, vatPct: v.vatPct == null ? null : (v.vatPct as number), status: v.status, buyer, signedOn: v.signedOn, collected: v.collected,
      };
    });
  },
  async apply(tx, { orgId, rows, asOf }) {
    const out = outcome();
    if (!rows.length) return out;
    const propertyId = rows[0]!.propertyId as string;
    const [prop] = await tx.select().from(s.property).where(eq(s.property.id, propertyId));
    if (!prop) throw new Error("Property not found");
    if (prop.type !== "development" && prop.type !== "land") {
      const [let_] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from unit where property_id = ${propertyId} and deleted_at is null`).then((r) => r.rows);
      if ((let_?.n ?? 0) > 0) {
        for (const r of rows) out.failed.push({ rowNo: r.rowNo, message: `${prop.name} is a rental property with units. Choose a development, or type a new name on the upload form.` });
        return out;
      }
      await tx.update(s.property).set({ type: "development", status: "development" }).where(eq(s.property.id, propertyId));
    }
    let [project] = await tx.select().from(s.developmentProject).where(and(eq(s.developmentProject.propertyId, propertyId), isNull(s.developmentProject.deletedAt)));
    if (!project) {
      [project] = await tx.insert(s.developmentProject).values({ orgId, propertyId, name: prop.name, status: "construction", totalBudget: "0", currency: (rows[0]!.currency as string) ?? "EUR", exitStrategy: "sell" }).returning();
    }
    const existing = await tx.select().from(s.developmentSale).where(and(eq(s.developmentSale.projectId, project!.id), isNull(s.developmentSale.deletedAt)));
    const byKey = new Map(existing.map((e) => [saleKey(e.unitLabel), e]));
    for (const r of rows) {
      try {
        await tx.transaction(async (sp) => {
          const cur = byKey.get(saleKey(r.unit as string));
          const stage = (r.status === "withdrawn" ? null : (r.status as SaleStage | null)) ?? cur?.stage ?? "available";
          const dates = stageDates(stage, { reservedOn: cur?.reservedOn ?? null, reservedUntil: cur?.reservedUntil ?? null, preContractOn: cur?.preContractOn ?? null, signedOn: cur?.signedOn ?? null }, asOf);
          if (r.signedOn) {
            if (stage === "sold") dates.signedOn = r.signedOn as string;
            else if (stage === "pre_contract") dates.preContractOn = r.signedOn as string;
            else if (stage === "reserved") { dates.reservedOn = r.signedOn as string; dates.reservedUntil = addDaysIso(r.signedOn as string, RESERVATION_DAYS); }
          }
          const values = {
            unitLabel: r.unit as string, unitType: ((r.unitType as SaleUnitType | null) ?? cur?.unitType ?? "apartment") as SaleUnitType, building: (r.building as string | null) ?? cur?.building ?? null, floor: (r.floor as string | null) ?? cur?.floor ?? null,
            rooms: (r.rooms as number | null) ?? cur?.rooms ?? null, areaSqm: r.areaSqm == null ? (cur?.areaSqm ?? null) : money(r.areaSqm as number),
            outdoorSqm: r.outdoorSqm == null ? (cur?.outdoorSqm ?? null) : money(r.outdoorSqm as number), listPrice: money(r.listPrice as number),
            agreedPrice: r.agreedPrice != null ? money(r.agreedPrice as number) : stage === "available" ? null : (cur?.agreedPrice ?? null),
            currency: r.currency as string, vatPct: r.vatPct == null ? (cur?.vatPct ?? null) : (r.vatPct as number).toFixed(2), stage,
            buyerName: stage === "available" ? null : ((r.buyer as string | null) ?? cur?.buyerName ?? null),
            collectedToDate: r.collected != null ? money(r.collected as number) : (cur?.collectedToDate ?? "0"), ...dates,
          };
          if (!cur) {
            const [n] = await sp.insert(s.developmentSale).values({ orgId, projectId: project!.id, ...values }).returning();
            byKey.set(saleKey(n!.unitLabel), n!);
            out.created += 1;
            return;
          }
          if (cur.stage === "withdrawn") {
            out.unchanged += 1;
            return;
          }
          const changed = (Object.keys(values) as (keyof typeof values)[]).some((k) => (typeof values[k] === "string" && /^-?\d+(\.\d+)?$/.test(String(values[k])) ? !numEq(values[k], cur[k]) : (values[k] ?? null) !== (cur[k] ?? null)));
          if (!changed) {
            out.unchanged += 1;
            return;
          }
          await sp.update(s.developmentSale).set(values).where(eq(s.developmentSale.id, cur.id));
          out.updated += 1;
        });
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    return out;
  },
};

const addDaysIso = (v: string, n: number) => new Date(Date.parse(`${v}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ---------- property risk profile ----------

const EPC = /^(A\+|[A-G])$/;
const PROPERTY_RISK_FIELDS: FieldDef[] = [
  { ...PROPERTY_FIELD, required: true, hint: L("Property name exactly as in Trackr.", "Numele proprietății exact ca în Trackr.") },
  { key: "epcClass", required: false, label: L("Energy class (EPC)", "Clasa energetică"), synonyms: ["clasa energetica", "certificat energetic", "clasa cpe", "cpe", "epc class", "epc", "energy class"], example: "C", hint: L("A+, A, B, C, D, E, F or G, from the energy performance certificate.", "A+, A, B, C, D, E, F sau G, din certificatul de performanță energetică.") },
  { key: "energy", required: false, kind: "number", label: L("Energy use, kWh per sqm a year", "Consum de energie, kWh pe mp pe an"), synonyms: ["consum energie", "consum specific", "kwh/mp", "kwh/m2", "energy use", "kwh"], example: 145 },
  { key: "seismicClass", required: false, kind: "enum", label: L("Seismic class", "Clasa de risc seismic"), synonyms: ["clasa de risc seismic", "risc seismic", "clasa seismica", "seismic class", "seismic"], options: {
    RsIV: ["rsiv", "rs iv", "rs4", "rs 4", "clasa iv", "clasa 4", "iv", "4"],
    RsIII: ["rsiii", "rs iii", "rs3", "rs 3", "clasa iii", "clasa 3", "iii", "3"],
    RsII: ["rsii", "rs ii", "rs2", "rs 2", "clasa ii", "clasa 2", "ii", "2"],
    RsI: ["rsi", "rs i", "rs1", "rs 1", "clasa i", "clasa 1", "bulina rosie", "i", "1"],
    not_assessed: ["neexpertizat", "neexpertizata", "fara expertiza", "not assessed", "nu"],
  }, example: "RsIII", hint: L("RsI to RsIV under Law 212/2022, or 'not assessed' when there is no technical survey.", "RsI până la RsIV conform Legii 212/2022, sau „neexpertizat” când nu există expertiză tehnică.") },
  { key: "yearBuilt", required: false, kind: "number", label: L("Year built", "Anul construcției"), synonyms: ["anul constructiei", "an constructie", "an pif", "year built", "built"], example: 2008 },
  { key: "floodZone", required: false, kind: "bool", label: L("In a flood zone", "În zonă inundabilă"), synonyms: ["zona inundabila", "risc inundatie", "flood zone", "flood"], example: "nu" },
  { key: "sumInsured", required: false, kind: "money", label: L("Sum insured", "Sumă asigurată"), synonyms: ["suma asigurata", "valoare asigurata", "sum insured", "insured value"], example: 9000000 },
  CURRENCY_FIELD,
  { key: "insuranceEndsOn", required: false, kind: "date", label: L("Insurance end date", "Data expirării asigurării"), synonyms: ["data expirarii asigurarii", "expirare polita", "asigurare valabila pana la", "insurance end", "policy end"], example: "31.12.2027" },
  { key: "fireSafetyPermit", required: false, kind: "bool", label: L("Fire safety permit (ISU) in force", "Autorizație ISU în vigoare"), synonyms: ["autorizatie isu", "aviz isu", "isu", "fire safety permit", "fire permit"], example: "da" },
];

const propertyRisk: Template = {
  ...base("property_risk", L("Property risk profile", "Profil de risc al proprietăților"), L("One row per property: energy class, seismic class, flood zone, insurance and fire safety permit. Empty cells leave the current value unchanged.", "Un rând pentru fiecare proprietate: clasa energetică, clasa de risc seismic, zona inundabilă, asigurarea și autorizația ISU. Celulele goale nu schimbă valoarea existentă."), PROPERTY_RISK_FIELDS, [
    { key: "propertyName", label: L("Property", "Proprietate") },
    { key: "epcClass", label: L("Energy", "Energie") },
    { key: "seismicClass", label: L("Seismic", "Seismic") },
    { key: "floodText", label: L("Flood zone", "Zonă inundabilă") },
    { key: "insuranceEndsOn", label: L("Insured until", "Asigurat până la") },
  ]),
  validate(sheet, mapping, ctx) {
    return validateWith(sheet, mapping, PROPERTY_RISK_FIELDS, (v, fail) => {
      const p = resolveProperty(v, ctx);
      if (typeof p === "string") return fail("property", p), null;
      let epc: string | null = null;
      if (v.epcClass != null) {
        epc = String(v.epcClass).toUpperCase().replace(/\s/g, "");
        if (!EPC.test(epc)) return fail("epcClass", `Energy class "${v.epcClass}" must be A+, A, B, C, D, E, F or G`), null;
      }
      if (v.energy != null && (v.energy as number) < 0) return fail("energy", "Energy use cannot be negative"), null;
      if (v.yearBuilt != null && (!Number.isInteger(v.yearBuilt) || (v.yearBuilt as number) < 1800 || (v.yearBuilt as number) > 2100)) return fail("yearBuilt", `Year built "${v.yearBuilt}" must be a year such as 1975`), null;
      if (v.sumInsured != null && (v.sumInsured as number) < 0) return fail("sumInsured", "The sum insured cannot be negative"), null;
      return {
        propertyId: p.id, propertyName: p.name, epcClass: epc, energy: v.energy, seismicClass: v.seismicClass, yearBuilt: v.yearBuilt, floodZone: v.floodZone,
        floodText: v.floodZone == null ? "" : v.floodZone ? "yes" : "no", sumInsured: v.sumInsured, currency: v.currency ?? sheet.defaultCurrency ?? ctx.defaultCurrency,
        insuranceEndsOn: v.insuranceEndsOn, fireSafetyPermit: v.fireSafetyPermit,
      };
    });
  },
  async apply(tx, { rows }) {
    const out = outcome();
    for (const r of rows) {
      try {
        const res = await tx.transaction(async (sp) => {
          const [hit] = await sp.select().from(s.property).where(eq(s.property.id, r.propertyId as string));
          if (!hit) throw new Error("Property not found");
          const set: Partial<typeof s.property.$inferInsert> = {};
          if (r.epcClass != null && hit.epcClass !== r.epcClass) set.epcClass = r.epcClass as "A";
          if (r.energy != null && !numEq(hit.energyKwhSqmYear, r.energy)) set.energyKwhSqmYear = (r.energy as number).toFixed(1);
          if (r.seismicClass != null && hit.seismicClass !== r.seismicClass) set.seismicClass = r.seismicClass as "RsI";
          if (r.yearBuilt != null && hit.yearBuilt !== r.yearBuilt) set.yearBuilt = r.yearBuilt as number;
          if (r.floodZone != null && hit.floodZone !== r.floodZone) set.floodZone = r.floodZone as boolean;
          if (r.sumInsured != null && (!numEq(hit.sumInsured, r.sumInsured) || hit.sumInsuredCurrency !== r.currency)) Object.assign(set, { sumInsured: money(r.sumInsured as number), sumInsuredCurrency: r.currency as string });
          if (r.insuranceEndsOn != null && hit.insuranceEndsOn !== r.insuranceEndsOn) set.insuranceEndsOn = r.insuranceEndsOn as string;
          if (r.fireSafetyPermit != null && hit.fireSafetyPermit !== r.fireSafetyPermit) set.fireSafetyPermit = r.fireSafetyPermit as boolean;
          if (!Object.keys(set).length) return "unchanged" as const;
          await sp.update(s.property).set(set).where(eq(s.property.id, hit.id));
          return "updated" as const;
        });
        out[res] = (out[res] as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    return out;
  },
};

// ---------- tenant credit grades ----------

const TENANT_GRADE_FIELDS: FieldDef[] = [
  { key: "tenant", required: false, label: L("Tenant", "Chiriaș"), synonyms: ["nume chirias", "chirias", "denumire", "tenant name", "tenant", "client"], example: "Exemplu Retail SRL" },
  { key: "taxId", required: false, kind: "taxId", label: L("Tax ID (CUI)", "CUI"), synonyms: ["cui", "cif", "cod fiscal", "tax id"], example: "RO123456", hint: L("Matched first. Without it the tenant is matched by name.", "Se potrivește primul. Fără el chiriașul se caută după nume.") },
  { key: "grade", required: true, kind: "number", label: L("Credit grade (1-5)", "Nota de credit (1-5)"), synonyms: ["nota de credit", "nota credit", "rating", "scor", "credit grade", "grade"], example: 2, hint: L("1 very strong, 2 strong, 3 adequate, 4 weak, 5 distressed.", "1 foarte solid, 2 solid, 3 adecvat, 4 slab, 5 în dificultate.") },
  { key: "gradedOn", required: false, kind: "date", label: L("Graded on", "Data notei"), synonyms: ["data notei", "data raport", "data", "graded on", "date"], example: "30.11.2026", hint: L("Empty: the import date.", "Gol: data importului.") },
  { key: "source", required: false, label: L("Source", "Sursă"), synonyms: ["sursa", "birou de credit", "source", "bureau"], example: "Raport birou de credit" },
];

const tenantGrades: Template = {
  ...base("tenant_grades", L("Tenant credit grades", "Note de credit ale chiriașilor"), L("One row per tenant with a credit grade from 1 (very strong) to 5 (distressed), for example after a credit bureau review.", "Un rând pentru fiecare chiriaș, cu o notă de credit de la 1 (foarte solid) la 5 (în dificultate), de exemplu după un raport de la biroul de credit."), TENANT_GRADE_FIELDS, [
    { key: "tenant", label: L("Tenant", "Chiriaș") },
    { key: "taxId", label: L("Tax ID", "CUI") },
    { key: "grade", label: L("Grade", "Nota") },
    { key: "source", label: L("Source", "Sursă") },
  ]),
  validate(sheet, mapping, _ctx) {
    return validateWith(sheet, mapping, TENANT_GRADE_FIELDS, (v, fail) => {
      if (v.tenant == null && v.taxId == null) return fail("tenant", "Give the tenant name or tax ID"), null;
      const g = v.grade as number;
      if (!Number.isInteger(g) || g < 1 || g > 5) return fail("grade", `Credit grade "${g}" must be a whole number from 1 to 5`), null;
      return { tenant: v.tenant ?? "", taxId: v.taxId, grade: g, gradedOn: v.gradedOn, source: v.source };
    });
  },
  async apply(tx, { rows, asOf }) {
    const out = outcome();
    const tenants = await tx.select().from(s.tenant).where(isNull(s.tenant.deletedAt));
    for (const r of rows) {
      try {
        const hits = r.taxId ? tenants.filter((t) => t.taxId === r.taxId) : tenants.filter((t) => fold(t.name) === fold(r.tenant as string));
        if (!hits.length) throw new Error(`Tenant "${r.tenant || r.taxId}" does not exist. Import the rent roll first, or check the spelling.`);
        let changed = false;
        for (const t of hits) {
          const set = { creditGrade: r.grade as number, creditGradeOn: (r.gradedOn as string | null) ?? asOf, creditSource: (r.source as string | null) ?? t.creditSource };
          if (t.creditGrade === set.creditGrade && t.creditGradeOn === set.creditGradeOn && t.creditSource === set.creditSource) continue;
          await tx.update(s.tenant).set(set).where(eq(s.tenant.id, t.id));
          changed = true;
        }
        if (changed) out.updated = (out.updated as number) + 1;
        else out.unchanged = (out.unchanged as number) + 1;
      } catch (err) {
        out.failed.push({ rowNo: r.rowNo, message: errorText(err) });
      }
    }
    return out;
  },
};

export const TEMPLATES: Template[] = [rentRoll, expenses, valuations, budgets, loans, loanSchedule, bankStatement, salesInventory, propertyRisk, tenantGrades];
export const templateOf = (key: unknown): Template | undefined => TEMPLATES.find((t) => t.key === key);
/** Every column name any template knows: used to find the header row. */
export const ALL_TEMPLATE_FIELDS: FieldDef[] = TEMPLATES.flatMap((t) => t.fields);
