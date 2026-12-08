"use server";

import { schema } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin, type Ctx, inOrg, requireCtx, type Role } from "@/lib/context";
import { authDb } from "@/lib/db";
import { findOrCreateUser, MIN_PASSWORD, normaliseEmail } from "@/lib/users";

const ROLES = schema.memberRole.enumValues;
const UUID = /^[0-9a-f-]{36}$/i;
const back = (q: string) => redirect(`/settings?${q}#members`);

/** Only an owner may hand out or take away the owner role. */
function assertMayGrant(ctx: Ctx, role: Role) {
  if (role === "owner" && ctx.role !== "owner") throw new Error("Only an owner can make someone an owner");
}

async function ownerCount(ctx: Ctx) {
  const rows = await inOrg(ctx, (tx) => tx.select({ id: schema.membership.id }).from(schema.membership).where(and(eq(schema.membership.role, "owner"), isNull(schema.membership.deletedAt))));
  return rows.length;
}

/**
 * Adds a person to the organization. A new email gets an account with the initial password
 * given here (tell them to change it). An existing account is added as it is; its password
 * is not touched.
 */
export async function addMemberAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const email = normaliseEmail(formData.get("email"));
  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const password = String(formData.get("password") ?? "");
  const role = ROLES.find((r) => r === formData.get("role"));
  if (!email || !role) back(`memberError=${encodeURIComponent("Enter a valid email address and choose a role.")}`);
  assertMayGrant(ctx, role!);

  let user: { id: string; created: boolean };
  try {
    user = await findOrCreateUser(authDb(), { email: email!, name: name || email!.split("@")[0]!, password });
  } catch {
    back(`memberError=${encodeURIComponent(`This is a new account: give it an initial password of at least ${MIN_PASSWORD} characters.`)}`);
  }
  await inOrg(ctx, async (tx) => {
    const [existing] = await tx.select().from(schema.membership).where(eq(schema.membership.userId, user!.id));
    if (existing) await tx.update(schema.membership).set({ role: role!, deletedAt: null }).where(eq(schema.membership.id, existing.id));
    else await tx.insert(schema.membership).values({ orgId: ctx.orgId, userId: user!.id, role: role! });
  });
  revalidatePath("/settings");
  back(`memberAdded=${user!.created ? "new" : "existing"}`);
}

export async function changeMemberAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const id = String(formData.get("membershipId"));
  const intent = formData.get("intent");
  const role = ROLES.find((r) => r === formData.get("role"));
  if (!UUID.test(id)) throw new Error("Invalid member");

  const [target] = await inOrg(ctx, (tx) => tx.select().from(schema.membership).where(and(eq(schema.membership.id, id), isNull(schema.membership.deletedAt))));
  if (!target) throw new Error("Member not found");
  if (target.userId === ctx.userId) back(`memberError=${encodeURIComponent("You cannot change or remove your own membership.")}`);
  if (target.role === "owner" && ctx.role !== "owner") throw new Error("Only an owner can change an owner");
  const losesOwner = target.role === "owner" && (intent === "remove" || role !== "owner");
  if (losesOwner && (await ownerCount(ctx)) <= 1) back(`memberError=${encodeURIComponent("An organization needs at least one owner.")}`);

  if (intent === "remove") {
    await inOrg(ctx, (tx) => tx.update(schema.membership).set({ deletedAt: new Date() }).where(eq(schema.membership.id, id)));
  } else {
    if (!role) throw new Error("Choose a role");
    assertMayGrant(ctx, role);
    await inOrg(ctx, (tx) => tx.update(schema.membership).set({ role }).where(eq(schema.membership.id, id)));
  }
  revalidatePath("/settings");
  back("memberSaved=1");
}

/** Renames the organization and sets its default language. Owners and asset managers. */
export async function saveOrganizationAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const name = String(formData.get("name") ?? "").trim().slice(0, 120);
  const locale = formData.get("locale") === "en" ? "en" : "ro";
  const vat = Number(String(formData.get("vat") ?? "").replace(",", "."));
  if (!name) throw new Error("The organization needs a name");
  if (!Number.isFinite(vat) || vat < 0 || vat > 100) redirect("/settings?orgError=vat");
  await inOrg(ctx, (tx) => tx.update(schema.organization).set({ name, defaultLocale: locale, commercialVatPct: vat.toFixed(2) }).where(eq(schema.organization.id, ctx.orgId)));
  revalidatePath("/", "layout");
  redirect("/settings?orgSaved=1");
}
