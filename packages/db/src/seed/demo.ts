/**
 * Demo organization: a FICTIONAL Bucharest portfolio. 8 properties, ~150 units,
 * 36 months of charges, payments, expenses, budgets, valuations and two loans.
 *
 * Deterministic: the same `asOf` date always produces the same data, so tests
 * and metric worked examples can rely on it. No real company, person or rate
 * is represented; FX rates are synthetic and marked source = 'demo'.
 */
import { eq, sql } from "drizzle-orm";
import { type Db, type Tx, withOrg } from "../client";
import * as s from "../schema/index";
import type { PnlLine } from "../schema/finance";

/** A fictional CUI with a correct control digit (key 753217532), so invoices pass the checks. */
function fakeCui(base7: number): string {
  const body = String(base7).padStart(7, "0").slice(-7);
  const key = "753217532";
  const padded = body.padStart(9, "0");
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(padded[i]) * Number(key[i]);
  return `${body}${((sum * 10) % 11) % 10}`;
}

/** A fictional Romanian IBAN with correct check digits (ISO 13616, mod 97). */
function fakeIban(bank: string, account: string): string {
  const bban = `${bank}${account.padStart(16, "0")}`;
  const digits = `${bban}RO00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const d of digits) r = (r * 10 + Number(d)) % 97;
  return `RO${String(98 - r).padStart(2, "0")}${bban}`;
}

export const DEMO_ORG_ID = "00000000-0000-4000-8000-00000000d3e0";
export const DEMO_USER_ID = "00000000-0000-4000-8000-00000000d3e1";

/** The date the demo data is built around: SEED_AS_OF if set, otherwise today. */
export const demoAsOf = () => process.env.SEED_AS_OF ?? new Date().toISOString().slice(0, 10);

// ---------- deterministic helpers ----------
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v}T00:00:00Z`);
const addDays = (v: string, n: number) => iso(new Date(day(v).getTime() + n * 86_400_000));
function addMonths(v: string, n: number) {
  const d = day(v);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), last));
  return iso(target);
}
const monthStart = (v: string) => `${v.slice(0, 7)}-01`;
const monthEnd = (v: string) => addDays(addMonths(monthStart(v), 1), -1);
const m2 = (n: number) => n.toFixed(2);

type PropertySpec = {
  name: string;
  type: (typeof s.propertyType.enumValues)[number];
  entity: 0 | 1 | 2;
  city: string;
  address: string;
  floors: { label: string; level: number; units: number; use: (typeof s.unitUse.enumValues)[number] }[];
  area: [number, number];
  erv: number;
  serviceCharge: number;
  capRate: number;
  opexPerSqmMonth: number;
  occupancy: number;
};

const officeFloors = (n: number, per: number) =>
  Array.from({ length: n }, (_, i) => ({ label: `Floor ${i + 1}`, level: i + 1, units: per, use: "office" as const }));
const resiFloors = (n: number, per: number) =>
  Array.from({ length: n }, (_, i) => ({ label: `Floor ${i + 1}`, level: i + 1, units: per, use: "apartment" as const }));

/** Where the fictional buildings stand: a spot in the named neighbourhood, not a real building. */
const PLACES: Record<string, { latitude: string; longitude: string; yearBuilt?: number }> = {
  "Aviatorilor Office Center": { latitude: "44.466800", longitude: "26.086900", yearBuilt: 2009 },
  "Floreasca Business Park": { latitude: "44.476500", longitude: "26.103200", yearBuilt: 2012 },
  "Dorobanti Residence": { latitude: "44.459300", longitude: "26.093800", yearBuilt: 2006 },
  "Herastrau Apartments": { latitude: "44.479900", longitude: "26.080500", yearBuilt: 2015 },
  "Obor Retail Gallery": { latitude: "44.450600", longitude: "26.126400", yearBuilt: 2003 },
  "Militari Logistics Hub": { latitude: "44.434700", longitude: "25.983600", yearBuilt: 2017 },
  "Unirii Mixed-Use": { latitude: "44.426300", longitude: "26.103900", yearBuilt: 1998 },
  // Pipera Gardens has no position on purpose: it shows the "city centre" fallback.
};

const PROPERTIES: PropertySpec[] = [
  { name: "Aviatorilor Office Center", type: "office", entity: 0, city: "Bucharest", address: "Sector 1", floors: officeFloors(6, 4), area: [240, 420], erv: 18, serviceCharge: 3.6, capRate: 0.0725, opexPerSqmMonth: 3.9, occupancy: 0.92 },
  { name: "Floreasca Business Park", type: "office", entity: 0, city: "Bucharest", address: "Sector 2", floors: officeFloors(5, 5), area: [180, 360], erv: 16, serviceCharge: 3.4, capRate: 0.075, opexPerSqmMonth: 3.7, occupancy: 0.84 },
  { name: "Dorobanti Residence", type: "residential", entity: 1, city: "Bucharest", address: "Sector 1", floors: resiFloors(8, 5), area: [45, 95], erv: 13, serviceCharge: 1.5, capRate: 0.055, opexPerSqmMonth: 1.9, occupancy: 0.93 },
  { name: "Herastrau Apartments", type: "residential", entity: 1, city: "Bucharest", address: "Sector 1", floors: resiFloors(5, 4), area: [55, 120], erv: 15, serviceCharge: 1.6, capRate: 0.0525, opexPerSqmMonth: 2.0, occupancy: 0.9 },
  { name: "Obor Retail Gallery", type: "retail", entity: 2, city: "Bucharest", address: "Sector 2", floors: [
      { label: "Ground floor", level: 0, units: 8, use: "retail" },
      { label: "Floor 1", level: 1, units: 8, use: "retail" },
    ], area: [60, 320], erv: 22, serviceCharge: 5.0, capRate: 0.08, opexPerSqmMonth: 7.4, occupancy: 0.88 },
  { name: "Militari Logistics Hub", type: "industrial", entity: 2, city: "Bucharest", address: "Sector 6", floors: [
      { label: "Ground floor", level: 0, units: 10, use: "industrial" },
    ], area: [600, 2200], erv: 4.6, serviceCharge: 0.8, capRate: 0.085, opexPerSqmMonth: 0.9, occupancy: 0.9 },
  { name: "Unirii Mixed-Use", type: "mixed_use", entity: 0, city: "Bucharest", address: "Sector 3", floors: [
      { label: "Ground floor", level: 0, units: 4, use: "retail" },
      ...officeFloors(3, 4),
    ], area: [120, 300], erv: 15, serviceCharge: 3.2, capRate: 0.07, opexPerSqmMonth: 3.5, occupancy: 0.81 },
  { name: "Pipera Gardens", type: "development", entity: 1, city: "Voluntari", address: "Ilfov", floors: [], area: [0, 0], erv: 0, serviceCharge: 0, capRate: 0, opexPerSqmMonth: 0, occupancy: 0 },
];

const COMPANY_A = ["Nordic", "Carpat", "Danube", "Aurora", "Vertex", "Lumen", "Atlas", "Orion", "Sigma", "Delta", "Polar", "Boreal", "Zenit", "Helios", "Vector"];
const COMPANY_B = ["Soft", "Consult", "Logistic", "Med", "Trade", "Design", "Capital", "Tech", "Foods", "Legal", "Retail", "Engineering", "Media", "Pharma", "Freight"];
const SECTORS = ["J", "M", "H", "Q", "G", "M", "K", "J", "I", "M", "G", "F", "J", "Q", "H"];
const FIRST = ["Andrei", "Maria", "Ioana", "Mihai", "Elena", "Radu", "Ana", "Vlad", "Irina", "Tudor", "Diana", "Paul"];
const LAST = ["Demoianu", "Exemplescu", "Fictivu", "Testeanu", "Modelaru", "Probescu", "Schitaru", "Machetaru"];

const OPEX_LINES: { code: string; ro: string; en: string; line: PnlLine; recoverable: boolean; share: number; annualMonth?: number }[] = [
  { code: "UTIL", ro: "Utilitati", en: "Utilities", line: "utilities", recoverable: true, share: 0.34 },
  { code: "MNT", ro: "Mentenanta", en: "Maintenance", line: "maintenance", recoverable: true, share: 0.22 },
  { code: "CLN", ro: "Curatenie si paza", en: "Cleaning and security", line: "cleaning_security", recoverable: true, share: 0.2 },
  { code: "PM", ro: "Administrare", en: "Property management", line: "property_management", recoverable: false, share: 0.1 },
  { code: "INS", ro: "Asigurare", en: "Insurance", line: "insurance", recoverable: false, share: 0.05, annualMonth: 1 },
  { code: "TAX", ro: "Impozit pe cladiri", en: "Property tax", line: "property_tax", recoverable: false, share: 0.09, annualMonth: 3 },
];

export interface SeedSummary {
  created: boolean;
  properties: number;
  units: number;
  leases: number;
  charges: number;
  payments: number;
  expenses: number;
}

async function insertMany<T extends Record<string, unknown>>(
  tx: Tx,
  table: Parameters<Tx["insert"]>[0],
  rows: T[],
  size = 500,
) {
  for (let i = 0; i < rows.length; i += size) {
    // biome-ignore lint: generic bulk insert helper
    await tx.insert(table).values(rows.slice(i, i + size) as never);
  }
}

export async function seedDemo(db: Db, opts: { asOf?: string } = {}): Promise<SeedSummary> {
  const asOf = opts.asOf ?? demoAsOf();
  const ctx = { orgId: DEMO_ORG_ID, userId: DEMO_USER_ID };
  const org = DEMO_ORG_ID;

  return withOrg(db, ctx, async (tx) => {
    const existing = await tx.select().from(s.organization).where(eq(s.organization.id, org));
    if (existing.length > 0) {
      // A demo organization made before the map existed gets its positions; nothing a person set is overwritten.
      for (const p of await tx.select().from(s.property)) {
        const place = PLACES[p.name];
        if (place && p.latitude == null && p.longitude == null) await tx.update(s.property).set({ ...place, yearBuilt: p.yearBuilt ?? place.yearBuilt }).where(eq(s.property.id, p.id));
      }
      await seedRiskProfile(tx, asOf);
      return { created: false, properties: 0, units: 0, leases: 0, charges: 0, payments: 0, expenses: 0 };
    }

    const rand = rng(20261204);
    const between = (a: number, b: number) => a + rand() * (b - a);
    const int = (a: number, b: number) => Math.floor(between(a, b + 1));
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
    const uuid = () => {
      const h = Array.from({ length: 32 }, () => Math.floor(rand() * 16).toString(16));
      h[12] = "4";
      h[16] = "8";
      return `${h.slice(0, 8).join("")}-${h.slice(8, 12).join("")}-${h.slice(12, 16).join("")}-${h.slice(16, 20).join("")}-${h.slice(20).join("")}`;
    };

    const historyStart = addMonths(monthStart(asOf), -36); // 36 full months plus the current one
    const vatRate = (d: string) => (d < "2025-08-01" ? 0.19 : 0.21);

    // ----- organization, user, entities, portfolios -----
    await tx
      .insert(s.appUser)
      .values({ id: DEMO_USER_ID, email: "demo@trackr.test", name: "Demo Owner", locale: "en" })
      .onConflictDoNothing();
    await tx.insert(s.organization).values({ id: org, name: "Carpathia Estates (demo)" });
    await tx.insert(s.membership).values({ orgId: org, userId: DEMO_USER_ID, role: "owner" });

    const entities = [
      { name: "Carpathia Office SRL", series: "CO", sector: 1 },
      { name: "Carpathia Living SRL", series: "CL", sector: 1 },
      { name: "Carpathia Retail & Logistics SRL", series: "CRL", sector: 2 },
    ].map((e, i) => ({
      id: uuid(), orgId: org, name: e.name, taxId: `RO${fakeCui(4100000 + i * 17)}`,
      regCom: `J40/${1200 + i * 31}/2018`, street: `Str. Exemplului nr. ${10 + i}`, city: `Sector ${e.sector}`, county: "RO-B",
      postalCode: `0${e.sector}1${String(100 + i).padStart(3, "0")}`, iban: fakeIban("BTRL", String(7000000 + i)),
      bankName: "Banca Exemplu", email: `facturi${i + 1}@carpathia.test`, invoiceSeries: e.series,
    }));
    await tx.insert(s.legalEntity).values(entities);

    const corePortfolio = { id: uuid(), orgId: org, name: "Core Income" };
    const devPortfolio = { id: uuid(), orgId: org, name: "Development" };
    await tx.insert(s.portfolio).values([corePortfolio, devPortfolio]);

    const categories = OPEX_LINES.map((c) => ({
      id: uuid(), orgId: org, code: c.code, nameRo: c.ro, nameEn: c.en, pnlLine: c.line, defaultRecoverable: c.recoverable,
    }));
    await tx.insert(s.expenseCategory).values(categories);
    const suppliers = ["Demo Facility Services SRL", "Demo Energie SA", "Demo Asigurari SA"].map((name) => ({
      id: uuid(), orgId: org, name,
    }));
    await tx.insert(s.supplier).values(suppliers);

    // ----- synthetic FX (EUR/RON), one rate per day -----
    const fx: (typeof s.fxRate.$inferInsert)[] = [];
    let rate = 4.94;
    for (let d = addDays(historyStart, -5); d <= asOf; d = addDays(d, 1)) {
      const dow = day(d).getUTCDay();
      if (dow !== 0 && dow !== 6) rate = Math.min(5.12, Math.max(4.9, rate + (rand() - 0.47) * 0.004));
      fx.push({ rateDate: d, currency: "EUR", ronPerUnit: rate.toFixed(4), source: "demo" });
    }
    for (let i = 0; i < fx.length; i += 500) {
      await tx.insert(s.fxRate).values(fx.slice(i, i + 500)).onConflictDoNothing();
    }

    // ----- collectors -----
    const properties: (typeof s.property.$inferInsert)[] = [];
    const buildings: (typeof s.building.$inferInsert)[] = [];
    const floors: (typeof s.floor.$inferInsert)[] = [];
    const units: (typeof s.unit.$inferInsert)[] = [];
    const unitAreas: (typeof s.unitArea.$inferInsert)[] = [];
    const tenants: (typeof s.tenant.$inferInsert)[] = [];
    const leases: (typeof s.lease.$inferInsert)[] = [];
    const versions: (typeof s.leaseVersion.$inferInsert)[] = [];
    const leaseUnits: (typeof s.leaseUnit.$inferInsert)[] = [];
    const steps: (typeof s.rentStep.$inferInsert)[] = [];
    const scTerms: (typeof s.serviceChargeTerm.$inferInsert)[] = [];
    const options: (typeof s.leaseOption.$inferInsert)[] = [];
    const securities: (typeof s.leaseSecurity.$inferInsert)[] = [];
    const activities: (typeof s.leasingActivity.$inferInsert)[] = [];
    const marketRents: (typeof s.marketRent.$inferInsert)[] = [];
    const statusHistory: (typeof s.unitStatusHistory.$inferInsert)[] = [];
    const charges: (typeof s.charge.$inferInsert)[] = [];
    const payments: (typeof s.payment.$inferInsert)[] = [];
    const allocations: (typeof s.paymentAllocation.$inferInsert)[] = [];
    const expenses: (typeof s.expense.$inferInsert)[] = [];
    const budgets: (typeof s.budget.$inferInsert)[] = [];
    const budgetLines: (typeof s.budgetLine.$inferInsert)[] = [];
    const valuations: (typeof s.valuation.$inferInsert)[] = [];
    const portfolioLinks: (typeof s.portfolioProperty.$inferInsert)[] = [];

    type Behaviour = "good" | "slow" | "worsening" | "defaulter";
    let tenantSeq = 0;
    const newTenant = (residential: boolean) => {
      tenantSeq += 1;
      const id = uuid();
      const roll = rand();
      const behaviour: Behaviour = roll < 0.8 ? "good" : roll < 0.92 ? "slow" : roll < 0.97 ? "worsening" : "defaulter";
      if (residential) {
        tenants.push({ id, orgId: org, name: `${pick(FIRST)} ${pick(LAST)} ${tenantSeq}`, kind: "natural_person", sectorCode: null });
      } else {
        const i = Math.floor(rand() * COMPANY_B.length);
        tenants.push({
          id, orgId: org, name: `${pick(COMPANY_A)} ${COMPANY_B[i]} ${tenantSeq} SRL`, kind: "company",
          taxId: `RO${fakeCui(2000000 + tenantSeq * 37)}`, sectorCode: SECTORS[i]!,
          address: `Str. Fictivă nr. ${tenantSeq}, Sector ${1 + (tenantSeq % 6)}, București`,
        });
      }
      return { id, behaviour };
    };

    const months: string[] = [];
    for (let m = historyStart; m <= monthStart(asOf); m = addMonths(m, 1)) months.push(m);
    const years = [...new Set(months.map((m) => Number(m.slice(0, 4))))];

    // ----- one lease, with its charges and payments -----
    function addLease(p: {
      spec: PropertySpec; entityId: string; unitId: string; gla: number; start: string; end: string; rentPerSqm: number;
      allowExtension: boolean;
    }) {
      const residential = p.spec.type === "residential";
      const tenant = newTenant(residential);
      const leaseId = uuid();
      const baseRent = Math.round(p.gla * p.rentPerSqm);
      let end = p.end;

      const v1 = uuid();
      const rentFreeMonths = !residential && rand() < 0.1 ? 3 : 0;
      const rentFreeEnd = rentFreeMonths ? addDays(addMonths(p.start, rentFreeMonths), -1) : null;

      // ~15% of commercial leases were extended once, at a slightly higher rent.
      let extensionFrom: string | null = null;
      let extendedRent = baseRent;
      if (p.allowExtension && !residential && rand() < 0.15) {
        const candidate = addMonths(asOf, -int(3, 14));
        if (candidate > addMonths(p.start, 6) && candidate < end) {
          extensionFrom = candidate;
          extendedRent = Math.round(baseRent * 1.04);
          end = addMonths(end, 36);
        }
      }
      const v1End = extensionFrom ? addDays(extensionFrom, -1) : end;

      leases.push({
        id: leaseId, orgId: org, tenantId: tenant.id, legalEntityId: p.entityId,
        reference: `L-${String(leases.length + 1).padStart(4, "0")}`,
        type: residential ? "residential" : "commercial",
        status: end < asOf ? "ended" : "active", startDate: p.start, endDate: end,
        contractCurrency: "EUR", invoiceCurrency: "RON", paymentTermsDays: 10,
      });
      versions.push({ id: v1, orgId: org, leaseId, versionNo: 1, effectiveFrom: p.start, endDate: p.end, reason: "original" });
      leaseUnits.push({ orgId: org, leaseVersionId: v1, unitId: p.unitId, areaSqm: m2(p.gla), fromDate: p.start, toDate: v1End });
      if (rentFreeEnd) {
        steps.push({ orgId: org, leaseVersionId: v1, fromDate: p.start, toDate: rentFreeEnd, amountPerMonth: "0.00", kind: "rent_free" });
        steps.push({ orgId: org, leaseVersionId: v1, fromDate: addDays(rentFreeEnd, 1), toDate: v1End, amountPerMonth: m2(baseRent), kind: "base" });
      } else {
        steps.push({ orgId: org, leaseVersionId: v1, fromDate: p.start, toDate: v1End, amountPerMonth: m2(baseRent), kind: "base" });
      }
      const sc = Math.round(p.gla * p.spec.serviceCharge);
      scTerms.push({ orgId: org, leaseVersionId: v1, method: "fixed", amountPerMonth: m2(sc) });
      if (extensionFrom) {
        const v2 = uuid();
        versions.push({ id: v2, orgId: org, leaseId, versionNo: 2, effectiveFrom: extensionFrom, endDate: end, reason: "extension" });
        leaseUnits.push({ orgId: org, leaseVersionId: v2, unitId: p.unitId, areaSqm: m2(p.gla), fromDate: extensionFrom, toDate: end });
        steps.push({ orgId: org, leaseVersionId: v2, fromDate: extensionFrom, toDate: end, amountPerMonth: m2(extendedRent), kind: "stepped" });
        scTerms.push({ orgId: org, leaseVersionId: v2, method: "fixed", amountPerMonth: m2(sc) });
      }
      if (!residential && rand() < 0.2) {
        const breakDate = addMonths(p.start, 36);
        if (breakDate > asOf && breakDate < end) {
          options.push({ orgId: org, leaseVersionId: v1, kind: "break", party: "tenant", exerciseDate: breakDate, noticeByDate: addMonths(breakDate, -6) });
        }
      }
      securities.push({
        orgId: org, leaseId, kind: residential || rand() < 0.5 ? "cash_deposit" : "bank_guarantee",
        amount: m2(baseRent * (residential ? 2 : 3)), expiresOn: residential ? null : addMonths(end, 3),
      });
      if (end >= asOf && end < addMonths(asOf, 12) && rand() < 0.4) {
        activities.push({ orgId: org, leaseId, kind: "renewal", stage: rand() < 0.5 ? "negotiating" : "heads_of_terms", updatedOn: addDays(asOf, -int(5, 40)) });
      }
      statusHistory.push({ orgId: org, unitId: p.unitId, status: "let", validFrom: p.start, validTo: end });

      // charges and payments, month by month
      const rentOn = (d: string) => {
        if (rentFreeEnd && d <= rentFreeEnd) return 0;
        return extensionFrom && d >= extensionFrom ? extendedRent : baseRent;
      };
      const active = months.filter((m) => m >= p.start && m <= end);
      const dueCount = active.filter((m) => addDays(m, 9) <= asOf).length;
      active.forEach((m, idx) => {
        const due = addDays(m, 9);
        const vat = residential ? 0 : vatRate(m);
        const rows: { id: string; gross: number }[] = [];
        for (const [type, net] of [["rent", rentOn(m)], ["service_charge", sc]] as const) {
          if (net <= 0) continue;
          const id = uuid();
          charges.push({
            id, orgId: org, leaseId, unitId: p.unitId, type, periodFrom: m, periodTo: monthEnd(m), dueDate: due,
            netAmount: m2(net), vatAmount: m2(net * vat), currency: "EUR",
          });
          rows.push({ id, gross: Number(m2(net)) + Number(m2(net * vat)) });
        }
        if (rows.length === 0) return;
        const fromEnd = dueCount - 1 - idx; // 0 = the most recent month already due
        const stillRunning = end >= monthStart(asOf);
        let delay = int(-3, 5);
        let pays = true;
        if (tenant.behaviour === "slow") delay = int(10, 35);
        if (tenant.behaviour === "worsening" && stillRunning) {
          if (fromEnd < 2) pays = false;
          else if (fromEnd < 8) delay = 8 + (8 - fromEnd) * 6;
        }
        if (tenant.behaviour === "defaulter" && stillRunning && fromEnd < 4) pays = false;
        const received = addDays(due, delay);
        if (!pays || received > asOf) return;
        const paymentId = uuid();
        const total = rows.reduce((a, r) => a + r.gross, 0);
        payments.push({
          id: paymentId, orgId: org, legalEntityId: p.entityId, tenantId: tenant.id, receivedOn: received,
          amount: m2(total), currency: "EUR", reference: `Rent ${m.slice(0, 7)}`, reconStatus: "reconciled",
        });
        for (const r of rows) allocations.push({ orgId: org, paymentId, chargeId: r.id, amount: m2(r.gross) });
      });
      return { contractedAnnual: (extensionFrom ? extendedRent : baseRent) * 12, activeNow: p.start <= asOf && end >= asOf };
    }

    // ----- properties -----
    let devPropertyId = "";
    const propertyStats: { id: string; spec: PropertySpec; gla: number; annualRent: number }[] = [];
    for (const spec of PROPERTIES) {
      const propertyId = uuid();
      const entityId = entities[spec.entity]!.id;
      const acquisitionDate = addMonths(historyStart, -int(12, 72));
      let gla = 0;
      let annualRent = 0;
      let monthlySc = 0;

      if (spec.type === "development") {
        devPropertyId = propertyId;
        properties.push({
          id: propertyId, orgId: org, name: spec.name, type: spec.type, status: "under_development", city: spec.city,
          address: spec.address, legalEntityId: entityId, acquisitionDate, acquisitionCost: "3200000.00",
          acquisitionCurrency: "EUR", landAreaSqm: "8400.00",
        });
        portfolioLinks.push({ orgId: org, portfolioId: devPortfolio.id, propertyId });
        for (const y of years) {
          if (`${y}-12-31` <= asOf) {
            valuations.push({ orgId: org, propertyId, valuationDate: `${y}-12-31`, value: m2(3_600_000 + (y - years[0]!) * 1_900_000), kind: "external", valuer: "Demo Valuers SRL", method: "residual" });
          }
        }
        continue;
      }

      const buildingId = uuid();
      buildings.push({ id: buildingId, orgId: org, propertyId, name: "Main building" });
      const useTypes = new Set<string>();
      let seq = 0;
      for (const f of spec.floors) {
        const floorId = uuid();
        floors.push({ id: floorId, orgId: org, buildingId, level: f.level, label: f.label, sortOrder: f.level });
        useTypes.add(f.use);
        for (let u = 0; u < f.units; u++) {
          seq += 1;
          const unitId = uuid();
          const area = Math.round(between(spec.area[0], spec.area[1]));
          gla += area;
          units.push({
            id: unitId, orgId: org, propertyId, floorId, code: `${f.level}.${String(u + 1).padStart(2, "0")}`,
            useType: f.use, lettable: true, positionIndex: u,
          });
          unitAreas.push({ orgId: org, unitId, glaSqm: m2(area), netSqm: m2(area * 0.9), validFrom: acquisitionDate });

          const erv = f.use === "retail" && spec.type === "mixed_use" ? spec.erv * 1.5 : spec.erv;
          const residential = spec.type === "residential";
          if (rand() > spec.occupancy) {
            // vacant now; some have been empty a long time
            const vacantSince = addMonths(asOf, -int(2, 16));
            const prevStart = addMonths(vacantSince, -int(24, 48));
            addLease({ spec, entityId, unitId, gla: area, start: prevStart, end: addDays(vacantSince, -1), rentPerSqm: erv * between(0.85, 1.0), allowExtension: false });
            statusHistory.push({ orgId: org, unitId, status: "vacant", validFrom: vacantSince, validTo: null });
            continue;
          }
          const factor = rand() < 0.18 ? between(0.7, 0.84) : between(0.88, 1.08);
          let start: string;
          let end: string;
          if (residential) {
            start = addMonths(asOf, -int(1, 22));
            start = addDays(monthStart(start), int(0, 20));
            end = addDays(addMonths(start, rand() < 0.7 ? 12 : 24), -1);
            while (end < asOf) end = addDays(addMonths(addDays(end, 1), 12), -1);
          } else {
            start = addDays(monthStart(addMonths(asOf, -int(4, 70))), int(0, 20));
            end = addDays(addMonths(start, int(3, 7) * 12), -1);
            if (end < asOf) end = addDays(addMonths(asOf, int(1, 30)), 0);
          }
          if (start > historyStart && rand() < 0.5) {
            const prevEnd = addDays(addMonths(start, -int(1, 4)), -1);
            const prevStart = addMonths(prevEnd, -int(24, 40));
            addLease({ spec, entityId, unitId, gla: area, start: prevStart, end: prevEnd, rentPerSqm: erv * factor * 0.93, allowExtension: false });
          }
          const r = addLease({ spec, entityId, unitId, gla: area, start, end, rentPerSqm: erv * factor, allowExtension: true });
          if (r.activeNow) {
            annualRent += r.contractedAnnual;
            monthlySc += Math.round(area * spec.serviceCharge);
          }
        }
      }
      for (const use of useTypes) {
        const erv = use === "retail" && spec.type === "mixed_use" ? spec.erv * 1.5 : spec.erv;
        marketRents.push({ orgId: org, propertyId, useType: use, ervPerSqmMonth: m2(erv), validFrom: historyStart, source: "Demo market survey" });
      }

      const value = annualRent / spec.capRate;
      properties.push({
        id: propertyId, orgId: org, name: spec.name, type: spec.type, status: "operating", city: spec.city, address: spec.address,
        legalEntityId: entityId, acquisitionDate, acquisitionCost: m2(Math.round((value * 0.82) / 1000) * 1000), acquisitionCurrency: "EUR",
      });
      portfolioLinks.push({ orgId: org, portfolioId: corePortfolio.id, propertyId });
      propertyStats.push({ id: propertyId, spec, gla, annualRent });

      // valuations: one external valuation per completed year, growing ~3% a year
      const done = years.filter((y) => `${y}-12-31` <= asOf);
      done.forEach((y, i) => {
        const v = value * 1.03 ** (i - (done.length - 1));
        valuations.push({
          orgId: org, propertyId, valuationDate: `${y}-12-31`, value: m2(Math.round(v / 10_000) * 10_000), kind: "external",
          valuer: "Demo Valuers SRL", method: "income capitalisation", capRate: spec.capRate.toFixed(4),
        });
      });

      // expenses: monthly per category; insurance and property tax once a year
      for (const m of months) {
        OPEX_LINES.forEach((c, i) => {
          const monthNo = Number(m.slice(5, 7));
          if (c.annualMonth && c.annualMonth !== monthNo) return;
          const base = gla * spec.opexPerSqmMonth * c.share * (c.annualMonth ? 12 : 1);
          const seasonal = c.code === "UTIL" ? 1 + 0.35 * Math.cos(((monthNo - 1) / 12) * 2 * Math.PI) : 1;
          const net = base * seasonal * between(0.92, 1.08);
          const invoiceDate = addDays(m, int(14, 25));
          if (invoiceDate > asOf) return;
          expenses.push({
            orgId: org, propertyId, supplierId: suppliers[i % suppliers.length]!.id, categoryId: categories[i]!.id, nature: "opex",
            recoverable: c.recoverable, invoiceNo: `${c.code}-${m.slice(0, 7)}-${properties.length}`, invoiceDate,
            serviceFrom: m, serviceTo: c.annualMonth ? addDays(addMonths(m, 12), -1) : monthEnd(m),
            netAmount: m2(net), vatAmount: m2(net * vatRate(m)), currency: "EUR", dueDate: addDays(invoiceDate, 30),
            paidOn: addDays(invoiceDate, 30) <= asOf ? addDays(invoiceDate, int(15, 30)) : null,
          });
        });
      }

      // budgets: approved, per year, on the fixed P&L lines
      for (const y of years) {
        const budgetId = uuid();
        budgets.push({ id: budgetId, orgId: org, propertyId, year: y, version: 1, status: "approved" });
        for (let month = 1; month <= 12; month++) {
          budgetLines.push({ orgId: org, budgetId, pnlLine: "rental_income", month, amount: m2((annualRent / 12) * 1.03) });
          budgetLines.push({ orgId: org, budgetId, pnlLine: "service_charge_income", month, amount: m2(monthlySc * 1.02) });
          for (const c of OPEX_LINES) {
            budgetLines.push({ orgId: org, budgetId, pnlLine: c.line, month, amount: m2(gla * spec.opexPerSqmMonth * c.share * 0.97) });
          }
        }
      }
    }

    // ----- write everything, parents first -----
    for (const p of properties) Object.assign(p, PLACES[p.name] ?? {});
    await insertMany(tx, s.property, properties);
    await insertMany(tx, s.portfolioProperty, portfolioLinks);
    await insertMany(tx, s.building, buildings);
    await insertMany(tx, s.floor, floors);
    await insertMany(tx, s.unit, units);
    await insertMany(tx, s.unitArea, unitAreas);
    await insertMany(tx, s.marketRent, marketRents);
    await insertMany(tx, s.tenant, tenants);
    await insertMany(tx, s.lease, leases);
    await insertMany(tx, s.leaseVersion, versions);
    await insertMany(tx, s.leaseUnit, leaseUnits);
    await insertMany(tx, s.rentStep, steps);
    await insertMany(tx, s.serviceChargeTerm, scTerms);
    await insertMany(tx, s.leaseOption, options);
    await insertMany(tx, s.leaseSecurity, securities);
    await insertMany(tx, s.leasingActivity, activities);
    await insertMany(tx, s.unitStatusHistory, statusHistory);
    await insertMany(tx, s.charge, charges);
    await insertMany(tx, s.payment, payments);
    await insertMany(tx, s.paymentAllocation, allocations);
    await insertMany(tx, s.expense, expenses);
    await insertMany(tx, s.budget, budgets);
    await insertMany(tx, s.budgetLine, budgetLines);
    await insertMany(tx, s.valuation, valuations);

    // ----- two loans: one comfortable, one close to its LTV covenant -----
    const loanSpecs = [
      { name: "Office facility", props: [0, 1], ltv: 0.48, covenantLtv: 0.6, second: { kind: "dscr" as const, threshold: "1.2500" } },
      { name: "Retail and logistics facility", props: [4, 5], ltv: 0.56, covenantLtv: 0.6, second: { kind: "icr" as const, threshold: "2.0000" } },
    ];
    for (const ls of loanSpecs) {
      const secured = ls.props.map((i) => propertyStats.find((p) => p.spec === PROPERTIES[i])!);
      const value = secured.reduce((a, p) => a + p.annualRent / p.spec.capRate, 0);
      const signed = addMonths(monthStart(asOf), -30);
      const maturity = addMonths(signed, 84);
      const original = Math.round(((value * ls.ltv) / 0.9) / 10_000) * 10_000; // ~10% already repaid
      const loanId = uuid();
      await tx.insert(s.loan).values({
        id: loanId, orgId: org, legalEntityId: entities[secured[0]!.spec.entity]!.id, name: ls.name, lender: "Banca Demo SA",
        facilityAmount: m2(original), currency: "EUR", signedOn: signed, maturityDate: maturity, rateType: "floating",
        referenceRate: "EURIBOR 3M", marginPct: "2.6000", baseRatePct: "2.1000", amortisationType: "custom", paymentFrequencyMonths: 3,
      });
      await tx.insert(s.loanProperty).values(secured.map((p) => ({ orgId: org, loanId, propertyId: p.id })));
      const lines: (typeof s.loanScheduleLine.$inferInsert)[] = [];
      let balance = original;
      const quarterly = original * 0.01; // 4% a year, balloon at maturity
      for (let q = 1; q <= 28; q++) {
        const date = addMonths(signed, q * 3);
        const principal = q === 28 ? balance : quarterly;
        const interest = balance * 0.052 * 0.25;
        balance -= principal;
        lines.push({ orgId: org, loanId, date, principal: m2(principal), interest: m2(interest), closingBalance: m2(balance), kind: "scheduled" });
      }
      await tx.insert(s.loanScheduleLine).values(lines);
      await tx.insert(s.loanCovenant).values([
        { orgId: org, loanId, kind: "ltv", operator: "max", threshold: ls.covenantLtv.toFixed(4), testFrequency: "quarterly" },
        { orgId: org, loanId, kind: ls.second.kind, operator: "min", threshold: ls.second.threshold, testFrequency: "quarterly" },
      ]);
    }

    // ----- development project with a sales pipeline -----
    const projectId = uuid();
    await tx.insert(s.developmentProject).values({
      id: projectId, orgId: org, propertyId: devPropertyId, name: "Pipera Gardens, phase 1", status: "construction",
      totalBudget: "14200000.00", plannedStart: addMonths(asOf, -16), plannedCompletion: addMonths(asOf, 11), exitStrategy: "sell",
    });
    await tx.insert(s.developmentStage).values([
      { orgId: org, projectId, name: "Permitting", plannedStart: addMonths(asOf, -16), plannedEnd: addMonths(asOf, -11), actualStart: addMonths(asOf, -16), actualEnd: addMonths(asOf, -10), pctComplete: "100.00" },
      { orgId: org, projectId, name: "Structure", plannedStart: addMonths(asOf, -10), plannedEnd: addMonths(asOf, 1), actualStart: addMonths(asOf, -9), pctComplete: "78.00" },
      { orgId: org, projectId, name: "Envelope and installations", plannedStart: addMonths(asOf, -1), plannedEnd: addMonths(asOf, 7), actualStart: addMonths(asOf, -1), pctComplete: "12.00" },
      { orgId: org, projectId, name: "Fit-out and handover", plannedStart: addMonths(asOf, 6), plannedEnd: addMonths(asOf, 11), pctComplete: "0.00" },
    ]);
    await tx.insert(s.developmentBudgetLine).values([
      { orgId: org, projectId, category: "Land and permits", budget: "3400000.00", committed: "3400000.00", actual: "3380000.00" },
      { orgId: org, projectId, category: "Structure", budget: "4600000.00", committed: "4450000.00", actual: "3620000.00" },
      { orgId: org, projectId, category: "Envelope and installations", budget: "3300000.00", committed: "2100000.00", actual: "410000.00" },
      { orgId: org, projectId, category: "Fit-out", budget: "1900000.00", committed: "250000.00", actual: "0.00" },
      { orgId: org, projectId, category: "Fees, marketing, contingency", budget: "1000000.00", committed: "520000.00", actual: "390000.00" },
    ]);
    const sales: (typeof s.developmentSale.$inferInsert)[] = [];
    for (let i = 1; i <= 24; i++) {
      const rooms = i % 4 === 0 ? 4 : i % 3 === 0 ? 3 : 2;
      const sqm = Math.round((rooms === 2 ? between(52, 64) : rooms === 3 ? between(72, 88) : between(96, 118)) * 10) / 10;
      const list = Math.round((sqm * between(2_450, 2_750)) / 500) * 500;
      const stage = i <= 8 ? "sold" : i <= 13 ? "pre_contract" : i <= 17 ? "reserved" : "available";
      const agreed = stage === "available" || stage === "reserved" ? null : m2(list * between(0.95, 1.0));
      const committed = stage === "sold" || stage === "pre_contract" ? addMonths(asOf, -int(1, 9)) : null;
      const reservedOn = stage === "reserved" ? addDays(asOf, -int(5, i === 17 ? 70 : 50)) : null;
      sales.push({
        orgId: org, projectId, unitLabel: `A${String(i).padStart(2, "0")}`, unitType: "apartment", building: "A", floor: String(Math.ceil(i / 4)), rooms, areaSqm: m2(sqm),
        outdoorSqm: m2(Math.round(between(4, 14))), stage, listPrice: m2(list), agreedPrice: agreed, vatPct: "21.00",
        buyerName: stage === "available" ? null : `Demo Buyer ${i}`,
        reservedOn, reservedUntil: reservedOn ? addDays(reservedOn, 60) : null, depositAmount: reservedOn ? m2(list * 0.05) : null,
        preContractOn: committed, signedOn: stage === "sold" ? committed : null,
        collectedToDate: stage === "sold" ? m2(Number(agreed)) : stage === "pre_contract" ? m2(Number(agreed) * 0.3) : stage === "reserved" ? m2(list * 0.05) : "0.00",
      });
    }
    for (let i = 1; i <= 10; i++) {
      sales.push({
        orgId: org, projectId, unitLabel: `P${String(i).padStart(2, "0")}`, unitType: "parking", floor: "-1", areaSqm: "12.50",
        stage: i <= 4 ? "sold" : "available", listPrice: "12000.00", agreedPrice: i <= 4 ? "12000.00" : null, vatPct: "21.00",
        buyerName: i <= 4 ? `Demo Buyer ${i}` : null, preContractOn: i <= 4 ? addMonths(asOf, -int(1, 9)) : null, signedOn: i <= 4 ? addMonths(asOf, -1) : null,
        collectedToDate: i <= 4 ? "12000.00" : "0.00",
      });
    }
    await tx.insert(s.developmentSale).values(sales);

    await seedRiskProfile(tx, asOf);
    return {
      created: true, properties: properties.length, units: units.length, leases: leases.length,
      charges: charges.length, payments: payments.length, expenses: expenses.length,
    };
  });
}

/**
 * The demo's risk profile: energy and seismic classes, insurance, tenant credit grades and loan
 * hedges, all fictional. Fills only empty fields, so it also completes a demo made before the
 * Risks tab existed and never overwrites what a person entered.
 */
const RISK: Record<string, { epc: "A" | "B" | "C" | "D" | "E" | "F"; kwh: string; seismic: "RsII" | "RsIII" | "RsIV" | "not_assessed"; flood: boolean; insuredShare: number; insuredMonths: number; fire: boolean }> = {
  "Aviatorilor Office Center": { epc: "B", kwh: "98.0", seismic: "RsIV", flood: false, insuredShare: 0.75, insuredMonths: 9, fire: true },
  "Floreasca Business Park": { epc: "A", kwh: "82.0", seismic: "not_assessed", flood: false, insuredShare: 0.8, insuredMonths: 7, fire: true },
  "Dorobanti Residence": { epc: "C", kwh: "138.0", seismic: "RsIII", flood: false, insuredShare: 0.7, insuredMonths: 11, fire: true },
  "Herastrau Apartments": { epc: "B", kwh: "112.0", seismic: "not_assessed", flood: true, insuredShare: 0.7, insuredMonths: 5, fire: true },
  "Obor Retail Gallery": { epc: "E", kwh: "232.0", seismic: "RsIII", flood: false, insuredShare: 0.65, insuredMonths: 1, fire: true },
  "Militari Logistics Hub": { epc: "D", kwh: "161.0", seismic: "not_assessed", flood: false, insuredShare: 0.8, insuredMonths: 8, fire: true },
  "Unirii Mixed-Use": { epc: "F", kwh: "288.0", seismic: "RsII", flood: false, insuredShare: 0.6, insuredMonths: 10, fire: false },
};

async function seedRiskProfile(tx: Tx, asOf: string) {
  for (const p of await tx.select().from(s.property)) {
    const r = RISK[p.name];
    if (!r || p.epcClass != null || p.seismicClass != null) continue;
    const latest = await tx.execute<{ value: number }>(sql`select value::float8 as value from valuation where property_id = ${p.id} and deleted_at is null order by valuation_date desc limit 1`);
    const value = latest.rows[0]?.value ?? 0;
    await tx.update(s.property).set({
      epcClass: r.epc, energyKwhSqmYear: r.kwh, seismicClass: r.seismic, floodZone: r.flood, fireSafetyPermit: r.fire,
      sumInsured: value > 0 ? (Math.round((value * r.insuredShare) / 10_000) * 10_000).toFixed(2) : null, sumInsuredCurrency: "EUR",
      insuranceEndsOn: addMonths(asOf, r.insuredMonths).slice(0, 8) + "28",
    }).where(eq(s.property.id, p.id));
  }
  // Credit grades for companies only, spread 1 to 5 by a fixed rule on the tenant id: mostly 2 and 3.
  const GRADES = [1, 2, 2, 2, 3, 3, 3, 2, 3, 4, 2, 3, 1, 2, 3, 5];
  for (const t of await tx.select().from(s.tenant)) {
    if (t.kind !== "company" || t.creditGrade != null) continue;
    const h = [...t.id.replace(/-/g, "")].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
    await tx.update(s.tenant).set({ creditGrade: GRADES[h % GRADES.length]!, creditGradeOn: addMonths(asOf, -2), creditSource: "Demo credit bureau report" }).where(eq(s.tenant.id, t.id));
  }
  // One loan fully swapped to maturity, one half capped with a cap ending early.
  for (const l of await tx.select().from(s.loan)) {
    if (l.hedgeKind != null || (l.name !== "Office facility" && l.name !== "Retail and logistics facility")) continue;
    const office = l.name === "Office facility";
    await tx.update(s.loan).set(office
      ? { hedgeKind: "swap", hedgedPct: "100.00", hedgeEndsOn: l.maturityDate }
      : { hedgeKind: "cap", hedgedPct: "50.00", hedgeEndsOn: addMonths(l.maturityDate, -24), capStrikePct: "3.5000" }).where(eq(s.loan.id, l.id));
  }
  await seedTenantContacts(tx, asOf);
}

/**
 * Fictional contacts on the demo tenants, on the reserved .test domain so no email can reach
 * anyone: an accounts contact for most companies, a direct address for most people. Some are
 * left without, so the "no email" cases show. Idempotent.
 */
async function seedTenantContacts(tx: Tx, asOf: string) {
  const have = new Set((await tx.select({ t: s.contact.tenantId }).from(s.contact)).map((r) => r.t));
  const slug = (n: string) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "tenant";
  const FIRST = ["Andrei", "Ioana", "Mihai", "Elena", "Radu", "Ana", "Bogdan", "Cristina", "Vlad", "Irina"];
  const LAST = ["Popescu", "Ionescu", "Dumitru", "Stan", "Marin", "Georgescu", "Tudor", "Florea"];
  let i = 0;
  for (const t of await tx.select().from(s.tenant)) {
    if (have.has(t.id)) continue;
    i++;
    if (i % 7 === 0) continue;
    const who = `${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`;
    const company = t.kind === "company";
    await tx.insert(s.contact).values({
      orgId: t.orgId, tenantId: t.id, isPrimary: true, receivesReminders: true,
      name: company ? who : t.name,
      role: company ? (i % 3 === 0 ? "Financial director" : "Accounts") : null,
      email: company ? `contabilitate@${slug(t.name)}.test` : `${slug(t.name)}@mail.test`,
      phone: `+40 7${String(20 + (i % 70)).padStart(2, "0")} ${String(100 + ((i * 37) % 900))} ${String(100 + ((i * 53) % 900))}`,
    });
    if (company && i % 4 === 0) {
      await tx.insert(s.contact).values({ orgId: t.orgId, tenantId: t.id, name: `${FIRST[(i + 4) % FIRST.length]} ${LAST[(i + 1) % LAST.length]}`, role: "Facility manager", email: `facility@${slug(t.name)}.test`, receivesReminders: false });
    }
    if (i % 5 === 0) {
      await tx.insert(s.tenantNote).values({ orgId: t.orgId, tenantId: t.id, notedOn: addMonths(asOf, -1), body: company ? "Call with accounts: invoices go to the address above from next month." : "Tenant asked to pay on the 10th of each month; agreed." });
    }
  }
}
