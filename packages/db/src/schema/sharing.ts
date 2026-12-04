import { boolean, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { orgCols, orgFk, orgUnique } from "./_shared";

/** Read-only investor and bank access. Only a hash of the token is stored. */
export const shareLink = pgTable(
  "share_link",
  {
    ...orgCols(),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label"),
    scopeType: text("scope_type").$type<"organization" | "portfolio" | "property">().notNull(),
    scopeId: uuid("scope_id").notNull(),
    maskTenantNames: boolean("mask_tenant_names").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [orgUnique(t)],
);

export const shareLinkAccess = pgTable(
  "share_link_access",
  {
    ...orgCols(),
    shareLinkId: uuid("share_link_id").notNull(),
    accessedAt: timestamp("accessed_at", { withTimezone: true }).notNull().defaultNow(),
    ip: text("ip"),
  },
  (t) => [orgFk("share_link_access_link_fk", t, t.shareLinkId, shareLink)],
);

/** Thresholds and display defaults not tied to an insight rule. */
export const orgSetting = pgTable(
  "org_setting",
  {
    ...orgCols(),
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
  },
  (t) => [unique().on(t.orgId, t.key)],
);
