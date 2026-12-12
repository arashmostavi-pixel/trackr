import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, databaseUrl, schema, withOrg, withUser } from "../src/index";

const url = process.env.APP_DATABASE_URL;
if (!url) throw new Error("APP_DATABASE_URL is not set (run migrations first, see README)");

const { db, pool } = createDb(url);
const { organization, appUser, membership, property, building, auditLog } = schema;

const A = { orgId: randomUUID(), userId: randomUUID() };
const B = { orgId: randomUUID(), userId: randomUUID() };
let propA = "";
let propB = "";

async function seedOrg(ctx: typeof A, name: string) {
  return withOrg(db, ctx, async (tx) => {
    await tx.insert(appUser).values({ id: ctx.userId, email: `${ctx.userId}@example.test`, name });
    await tx.insert(organization).values({ id: ctx.orgId, name });
    await tx.insert(membership).values({ orgId: ctx.orgId, userId: ctx.userId, role: "owner" });
    const [p] = await tx
      .insert(property)
      .values({ orgId: ctx.orgId, name: `${name} Tower`, type: "office" })
      .returning();
    return p!.id;
  });
}

beforeAll(async () => {
  propA = await seedOrg(A, "Org A");
  propB = await seedOrg(B, "Org B");
});

afterAll(async () => {
  await pool.end();
});

describe("application role", () => {
  it("is not a superuser and cannot bypass row-level security", async () => {
    const r = await db.execute(
      sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
    );
    expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });
});

describe("organization isolation", () => {
  it("returns nothing without an organization context", async () => {
    expect(await db.select().from(property)).toHaveLength(0);
    expect(await db.select().from(organization)).toHaveLength(0);
  });

  it("shows an organization only its own rows", async () => {
    const rows = await withOrg(db, A, (tx) => tx.select().from(property));
    expect(rows.map((r) => r.id)).toEqual([propA]);
    const orgs = await withOrg(db, A, (tx) => tx.select().from(organization));
    expect(orgs.map((o) => o.id)).toEqual([A.orgId]);
  });

  it("cannot read another organization's row by id", async () => {
    const rows = await withOrg(db, A, (tx) =>
      tx.select().from(property).where(eq(property.id, propB)),
    );
    expect(rows).toHaveLength(0);
  });

  it("cannot insert a row into another organization", async () => {
    await expect(
      withOrg(db, A, (tx) =>
        tx.insert(property).values({ orgId: B.orgId, name: "Intruder", type: "office" }),
      ),
    ).rejects.toThrow();
  });

  it("cannot update another organization's row", async () => {
    const changed = await withOrg(db, A, (tx) =>
      tx.update(property).set({ name: "Hijacked" }).where(eq(property.id, propB)).returning(),
    );
    expect(changed).toHaveLength(0);
    const [b] = await withOrg(db, B, (tx) => tx.select().from(property));
    expect(b!.name).toBe("Org B Tower");
  });

  it("cannot move its own row into another organization", async () => {
    await expect(
      withOrg(db, A, (tx) =>
        tx.update(property).set({ orgId: B.orgId }).where(eq(property.id, propA)),
      ),
    ).rejects.toThrow();
  });

  it("cannot attach a child to another organization's parent", async () => {
    await expect(
      withOrg(db, A, (tx) =>
        tx.insert(building).values({ orgId: A.orgId, propertyId: propB, name: "Annex" }),
      ),
    ).rejects.toThrow();
  });

  it("lets a user list their own memberships before choosing an organization", async () => {
    const mine = await withUser(db, A.userId, (tx) => tx.select().from(membership));
    expect(mine.map((m) => m.orgId)).toEqual([A.orgId]);
  });
});

describe("connection strings", () => {
  it("derives the role URLs from the migration URL when they are not given", () => {
    const env = { MIGRATION_DATABASE_URL: "postgres://owner:secret@db.internal:5432/trackr?sslmode=require", APP_DB_PASSWORD: "a+b/c=", AUTH_DB_PASSWORD: "x" };
    expect(databaseUrl("app", env)).toBe("postgres://trackr_app:a%2Bb%2Fc%3D@db.internal:5432/trackr?sslmode=require");
    expect(databaseUrl("auth", env)).toBe("postgres://trackr_auth:x@db.internal:5432/trackr?sslmode=require");
    expect(databaseUrl("app", { ...env, APP_DATABASE_URL: "postgres://explicit" })).toBe("postgres://explicit");
    expect(() => databaseUrl("app", { MIGRATION_DATABASE_URL: env.MIGRATION_DATABASE_URL })).toThrow(/APP_DB_PASSWORD/);
  });
});

describe("cross-organization lookups", () => {
  it("resolves a share link by token hash only, and not once revoked or expired", async () => {
    const hash = randomUUID().replaceAll("-", "");
    const expired = randomUUID().replaceAll("-", "");
    await withOrg(db, A, (tx) =>
      tx.insert(schema.shareLink).values([
        { orgId: A.orgId, tokenHash: hash, scopeType: "organization", scopeId: A.orgId, expiresAt: new Date(Date.now() + 60_000) },
        { orgId: A.orgId, tokenHash: expired, scopeType: "organization", scopeId: A.orgId, expiresAt: new Date(Date.now() - 60_000) },
      ]),
    );
    const resolve = async (h: string) => (await db.execute(sql`select org_id from app.resolve_share_link(${h})`)).rows;
    expect(await resolve(hash)).toEqual([{ org_id: A.orgId }]);
    expect(await resolve(expired)).toEqual([]);
    expect(await resolve("unknown")).toEqual([]);
    // Without the function, and without an organization context, the table stays closed.
    expect(await db.select().from(schema.shareLink)).toHaveLength(0);
    await withOrg(db, A, (tx) => tx.update(schema.shareLink).set({ revokedAt: new Date() }));
    expect(await resolve(hash)).toEqual([]);
  });

  it("lets background jobs list organization ids, and nothing more", async () => {
    const r = await db.execute<{ id: string }>(sql`select app.list_org_ids() as id`);
    const ids = r.rows.map((x) => x.id);
    expect(ids).toContain(A.orgId);
    expect(ids).toContain(B.orgId);
    expect(await db.select().from(organization)).toHaveLength(0);
  });

  it("keeps authentication tables out of reach of the application role", async () => {
    await expect(db.execute(sql`select count(*) from auth.account`)).rejects.toThrow();
    await expect(db.execute(sql`select count(*) from auth.session`)).rejects.toThrow();
  });
});

describe("soft delete and audit", () => {
  it("refuses hard deletes", async () => {
    await expect(
      withOrg(db, A, (tx) => tx.delete(property).where(eq(property.id, propA))),
    ).rejects.toThrow();
  });

  it("records every change with the acting user", async () => {
    await withOrg(db, A, (tx) =>
      tx.update(property).set({ city: "Bucharest" }).where(eq(property.id, propA)),
    );
    const log = await withOrg(db, A, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.entityId, propA)).orderBy(auditLog.at),
    );
    expect(log.map((l) => l.action)).toEqual(["insert", "update"]);
    expect(log.every((l) => l.actorId === A.userId)).toBe(true);
    expect((log[1]!.before as { city: string | null }).city).toBeNull();
    expect((log[1]!.after as { city: string | null }).city).toBe("Bucharest");
  });

  it("keeps the audit log append-only and private to its organization", async () => {
    await expect(
      withOrg(db, A, (tx) => tx.update(auditLog).set({ action: "tampered" })),
    ).rejects.toThrow();
    const leaked = await withOrg(db, B, (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.entityId, propA)),
    );
    expect(leaked).toHaveLength(0);
  });
});

describe("schema guard", () => {
  it("every table has forced row-level security and at least one policy", async () => {
    const r = await db.execute<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policies: number;
      has_org: boolean;
    }>(sql`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity,
             (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
             exists (select 1 from pg_attribute a
                     where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped) as has_org
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
    `);
    expect(r.rows.length).toBeGreaterThan(10);
    const globalTables = new Set(["organization", "app_user", "fx_rate", "reference_rate"]);
    for (const t of r.rows) {
      expect(t.relrowsecurity, `${t.relname}: RLS enabled`).toBe(true);
      expect(t.relforcerowsecurity, `${t.relname}: RLS forced`).toBe(true);
      expect(t.policies, `${t.relname}: has a policy`).toBeGreaterThan(0);
      if (!globalTables.has(t.relname)) {
        expect(t.has_org, `${t.relname}: has org_id`).toBe(true);
      }
    }
  });
});

describe("data version (the web app's cache check)", () => {
  const version = (ctx: typeof A, org: string) =>
    withOrg(db, ctx, async (tx) => (await tx.execute<{ v: string }>(sql`select version::text as v from app.data_version where org_id = ${org}`)).rows[0]?.v ?? "none");

  it("rises with every write to the organization's data, in the same transaction", async () => {
    const before = Number(await version(A, A.orgId));
    await withOrg(db, A, (tx) => tx.update(property).set({ name: "Org A Tower renamed" }).where(eq(property.id, propA)));
    expect(Number(await version(A, A.orgId))).toBe(before + 1);
  });

  it("is not raised by a write that rolls back", async () => {
    const before = await version(A, A.orgId);
    await expect(
      withOrg(db, A, async (tx) => {
        await tx.update(property).set({ name: "never kept" }).where(eq(property.id, propA));
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    expect(await version(A, A.orgId)).toBe(before);
  });

  it("is visible only to its own organization and cannot be set by the application", async () => {
    expect(await version(B, A.orgId)).toBe("none");
    await expect(withOrg(db, A, (tx) => tx.execute(sql`update app.data_version set version = 0 where org_id = ${A.orgId}`))).rejects.toThrow();
  });
});
