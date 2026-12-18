import {
  jsonb,
  boolean,
  date,
  foreignKey,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { area, money, orgCols } from "./_shared";

export const propertyType = pgEnum("property_type", [
  "residential",
  "office",
  "retail",
  "industrial",
  "mixed_use",
  "land",
  "development",
]);

export const unitUse = pgEnum("unit_use", [
  "apartment",
  "office",
  "retail",
  "industrial",
  "storage",
  "parking",
  "other",
]);

/** The company that owns properties, borrows, holds bank accounts and issues invoices. */
export const legalEntity = pgTable(
  "legal_entity",
  {
    ...orgCols(),
    name: text("name").notNull(),
    taxId: text("tax_id"),
    country: text("country").notNull().default("RO"),
    vatRegistered: boolean("vat_registered").notNull().default(true),
    /** Details printed on invoices: trade register number, registered office, bank account. */
    regCom: text("reg_com"),
    street: text("street"),
    city: text("city"),
    /** ISO 3166-2:RO code, e.g. RO-B or RO-CJ. */
    county: text("county"),
    postalCode: text("postal_code"),
    iban: text("iban"),
    bankName: text("bank_name"),
    email: text("email"),
    phone: text("phone"),
    /** Invoice numbering: series and the next number. Numbers are never reused. */
    invoiceSeries: text("invoice_series"),
    invoiceNext: integer("invoice_next").notNull().default(1),
    /** Days from the invoice date to the due date when a lease does not say. */
    invoiceDueDays: integer("invoice_due_days").notNull().default(10),
    /** What ANAF's public register said on the last check (CompanyFacts). */
    anafProfile: jsonb("anaf_profile"),
    anafCheckedOn: date("anaf_checked_on"),
  },
  (t) => [unique().on(t.orgId, t.id)],
);

export const portfolio = pgTable(
  "portfolio",
  {
    ...orgCols(),
    name: text("name").notNull(),
  },
  (t) => [unique().on(t.orgId, t.id)],
);

export const property = pgTable(
  "property",
  {
    ...orgCols(),
    name: text("name").notNull(),
    type: propertyType("type").notNull(),
    status: text("status").notNull().default("operating"),
    address: text("address"),
    city: text("city"),
    legalEntityId: uuid("legal_entity_id"),
    acquisitionDate: date("acquisition_date"),
    acquisitionCost: money("acquisition_cost"),
    acquisitionCurrency: text("acquisition_currency"),
    landAreaSqm: area("land_area_sqm"),
    /** Map position in WGS84 degrees. Empty means "use the centre of the city". */
    latitude: numeric("latitude", { precision: 9, scale: 6 }),
    longitude: numeric("longitude", { precision: 9, scale: 6 }),
    yearBuilt: integer("year_built"),
    /** The photo (an attachment of kind "photo") shown at the top of the property page. */
    coverPhotoId: uuid("cover_photo_id"),
    // Risk profile. Empty means "not known yet"; the Risks tab counts how much is filled in.
    /** Energy performance certificate class: A+, A, B, C, D, E, F or G. */
    epcClass: text("epc_class").$type<"A+" | "A" | "B" | "C" | "D" | "E" | "F" | "G">(),
    /** Energy use from the certificate, kWh per sqm per year. */
    energyKwhSqmYear: numeric("energy_kwh_sqm_year", { precision: 8, scale: 1 }),
    /** Seismic risk class under Law 212/2022, or "not_assessed" when no technical survey exists. */
    seismicClass: text("seismic_class").$type<"RsI" | "RsII" | "RsIII" | "RsIV" | "not_assessed">(),
    /** In a flood risk zone on the official flood maps. */
    floodZone: boolean("flood_zone"),
    sumInsured: money("sum_insured"),
    sumInsuredCurrency: text("sum_insured_currency"),
    insuranceEndsOn: date("insurance_ends_on"),
    /** Fire safety permit (autorizație ISU) in force, where the building needs one. */
    fireSafetyPermit: boolean("fire_safety_permit"),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    foreignKey({
      columns: [t.orgId, t.legalEntityId],
      foreignColumns: [legalEntity.orgId, legalEntity.id],
    }),
  ],
);

export const portfolioProperty = pgTable(
  "portfolio_property",
  {
    ...orgCols(),
    portfolioId: uuid("portfolio_id").notNull(),
    propertyId: uuid("property_id").notNull(),
  },
  (t) => [
    unique().on(t.orgId, t.portfolioId, t.propertyId),
    foreignKey({
      columns: [t.orgId, t.portfolioId],
      foreignColumns: [portfolio.orgId, portfolio.id],
    }),
    foreignKey({
      columns: [t.orgId, t.propertyId],
      foreignColumns: [property.orgId, property.id],
    }),
  ],
);

export const building = pgTable(
  "building",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    name: text("name").notNull(),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    foreignKey({
      columns: [t.orgId, t.propertyId],
      foreignColumns: [property.orgId, property.id],
    }),
  ],
);

export const floor = pgTable(
  "floor",
  {
    ...orgCols(),
    buildingId: uuid("building_id").notNull(),
    level: integer("level").notNull(),
    label: text("label").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    foreignKey({
      columns: [t.orgId, t.buildingId],
      foreignColumns: [building.orgId, building.id],
    }),
  ],
);

export const unit = pgTable(
  "unit",
  {
    ...orgCols(),
    propertyId: uuid("property_id").notNull(),
    floorId: uuid("floor_id").notNull(),
    code: text("code").notNull(),
    useType: unitUse("use_type").notNull(),
    lettable: boolean("lettable").notNull().default(true),
    positionIndex: integer("position_index").notNull().default(0),
  },
  (t) => [
    unique().on(t.orgId, t.id),
    unique().on(t.orgId, t.propertyId, t.code),
    foreignKey({
      columns: [t.orgId, t.propertyId],
      foreignColumns: [property.orgId, property.id],
    }),
    foreignKey({
      columns: [t.orgId, t.floorId],
      foreignColumns: [floor.orgId, floor.id],
    }),
  ],
);

/** Effective-dated so a remeasurement does not rewrite history. */
export const unitArea = pgTable(
  "unit_area",
  {
    ...orgCols(),
    unitId: uuid("unit_id").notNull(),
    glaSqm: area("gla_sqm").notNull(),
    netSqm: area("net_sqm"),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
  },
  (t) => [
    foreignKey({
      columns: [t.orgId, t.unitId],
      foreignColumns: [unit.orgId, unit.id],
    }),
  ],
);
