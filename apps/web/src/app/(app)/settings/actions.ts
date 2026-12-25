"use server";

import { createHash, randomBytes } from "node:crypto";
import { schema } from "@trackr/db";
import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eraseFromClosed } from "@/lib/closing";
import { assertAdmin, inOrg, requireCtx } from "@/lib/context";

const UUID = /^[0-9a-f-]{36}$/i;

/** Creates a read-only link. The token is shown once; only its SHA-256 hash is stored. */
export async function createShareLinkAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const propertyId = String(formData.get("propertyId") ?? "");
  const days = Math.min(365, Math.max(1, Number(formData.get("days")) || 30));
  const token = randomBytes(32).toString("base64url");
  await inOrg(ctx, async (tx) => {
    if (propertyId) {
      if (!UUID.test(propertyId)) throw new Error("Invalid property");
      const [p] = await tx.select({ id: schema.property.id }).from(schema.property).where(eq(schema.property.id, propertyId));
      if (!p) throw new Error("Property not found");
    }
    await tx.insert(schema.shareLink).values({
      orgId: ctx.orgId,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      label: String(formData.get("label") ?? "").trim().slice(0, 120) || null,
      scopeType: propertyId ? "property" : "organization",
      scopeId: propertyId || ctx.orgId,
      maskTenantNames: formData.get("mask") === "on",
      expiresAt: new Date(Date.now() + days * 86_400_000),
    });
  });
  // Flash the token to the next page load only; it cannot be recovered afterwards.
  (await cookies()).set("trackr_flash_share", token, { path: "/settings", maxAge: 120, httpOnly: true, sameSite: "strict" });
  revalidatePath("/settings");
  redirect("/settings#share");
}

export async function revokeShareLinkAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const id = String(formData.get("id"));
  if (!UUID.test(id)) throw new Error("Invalid link");
  await inOrg(ctx, (tx) => tx.update(schema.shareLink).set({ revokedAt: new Date() }).where(eq(schema.shareLink.id, id)));
  revalidatePath("/settings");
  redirect("/settings#share");
}

/** GDPR erasure for a natural person: keeps the financial records, removes the person. */
export async function anonymiseTenantAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const id = String(formData.get("tenantId"));
  if (!UUID.test(id)) throw new Error("Choose a tenant");
  await inOrg(ctx, async (tx) => {
    const [t] = await tx.select({ name: schema.tenant.name }).from(schema.tenant).where(eq(schema.tenant.id, id));
    await tx.execute(sql`select app.anonymise_tenant(${id}::uuid)`);
    if (t && t.name !== "Anonymised tenant") await eraseFromClosed(tx, t.name);
  });
  revalidatePath("/", "layout");
  redirect("/settings?anonymised=1#privacy");
}
