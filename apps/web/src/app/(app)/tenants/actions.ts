"use server";

import { schema } from "@trackr/db";
import { today } from "@trackr/domain";
import { and, eq, isNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sendTenantStatement } from "@trackr/domain/mail";
import { assertWrite, inOrg, requireCtx } from "@/lib/context";
import { db } from "@/lib/db";
import { getMailer } from "@/lib/mail";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const opt = (f: FormData, k: string, max = 500) => str(f, k).slice(0, max) || null;
const idOf = (f: FormData, k: string) => {
  const v = str(f, k);
  if (!UUID.test(v)) throw new Error("Unknown record");
  return v;
};
const fail = (tenantId: string, msg: string, hash = "contacts"): never => redirect(`/tenants/${tenantId}?error=${encodeURIComponent(msg)}#${hash}`);

/** The tenant's own details: address, language for messages, reminders on or off, notes. */
export async function saveTenantAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const id = idOf(formData, "tenantId");
  const language = str(formData, "language") === "en" ? "en" : "ro";
  await inOrg(ctx, (tx) =>
    tx.update(schema.tenant).set({
      address: opt(formData, "address"),
      language,
      reminders: formData.get("reminders") === "on",
      notes: opt(formData, "notes", 4000),
    }).where(eq(schema.tenant.id, id)),
  );
  revalidatePath(`/tenants/${id}`);
  redirect(`/tenants/${id}?saved=1#details`);
}

/** Adds a contact, or updates one when `contactId` is given. One primary contact per tenant. */
export async function saveContactAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = idOf(formData, "tenantId");
  const contactId = str(formData, "contactId");
  const name = str(formData, "name").slice(0, 200);
  const email = str(formData, "email").toLowerCase().slice(0, 254) || null;
  const phone = str(formData, "phone").replace(/[^\d+()\s.-]/g, "").slice(0, 40) || null;
  if (!name) fail(tenantId, "Give the contact a name.");
  if (email && !EMAIL.test(email)) fail(tenantId, "That email address does not look right.");
  const values = {
    name,
    email,
    phone,
    role: opt(formData, "role", 120),
    isPrimary: formData.get("isPrimary") === "on",
    receivesReminders: formData.get("receivesReminders") === "on",
  };
  await inOrg(ctx, async (tx) => {
    let id = contactId;
    if (UUID.test(contactId)) {
      await tx.update(schema.contact).set(values).where(and(eq(schema.contact.id, contactId), eq(schema.contact.tenantId, tenantId)));
    } else {
      const [row] = await tx.insert(schema.contact).values({ orgId: ctx.orgId, tenantId, ...values }).returning({ id: schema.contact.id });
      id = row!.id;
    }
    if (values.isPrimary) {
      await tx.update(schema.contact).set({ isPrimary: false })
        .where(and(eq(schema.contact.tenantId, tenantId), ne(schema.contact.id, id), eq(schema.contact.isPrimary, true)));
    }
  });
  revalidatePath(`/tenants/${tenantId}`);
  redirect(`/tenants/${tenantId}?contact=1#contacts`);
}

export async function removeContactAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = idOf(formData, "tenantId");
  const contactId = idOf(formData, "contactId");
  await inOrg(ctx, (tx) =>
    tx.update(schema.contact).set({ deletedAt: new Date() })
      .where(and(eq(schema.contact.id, contactId), eq(schema.contact.tenantId, tenantId), isNull(schema.contact.deletedAt))),
  );
  revalidatePath(`/tenants/${tenantId}`);
  redirect(`/tenants/${tenantId}?removed=1#contacts`);
}

/** A dated note in the tenant's history: a call, a visit, an agreement. */
export async function addNoteAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = idOf(formData, "tenantId");
  const body = str(formData, "body").slice(0, 4000);
  const on = str(formData, "notedOn");
  if (!body) fail(tenantId, "Write the note first.", "history");
  await inOrg(ctx, (tx) => tx.insert(schema.tenantNote).values({ orgId: ctx.orgId, tenantId, body, notedOn: DATE.test(on) ? on : today() }));
  revalidatePath(`/tenants/${tenantId}`);
  redirect(`/tenants/${tenantId}?noted=1#history`);
}

/** Emails the tenant a statement of everything unpaid or due within a week, now. */
export async function sendStatementAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = idOf(formData, "tenantId");
  const contactIds = formData.getAll("contactId").map(String).filter((x) => UUID.test(x));
  const m = getMailer();
  if (!m) fail(tenantId, "Email is not set up on this server. Set SMTP_URL and MAIL_FROM in .env.", "messages");
  if (!contactIds.length) fail(tenantId, "Choose at least one contact.", "messages");
  const r = await sendTenantStatement(db(), { orgId: ctx.orgId, userId: ctx.userId }, tenantId, m!, contactIds);
  revalidatePath(`/tenants/${tenantId}`);
  if (r.status === "nothing") fail(tenantId, "Nothing is unpaid or due within a week, so there is nothing to send.", "messages");
  if (r.status === "no_email") fail(tenantId, "None of the chosen contacts has an email address.", "messages");
  if (r.status === "failed") fail(tenantId, `The mail server refused the message: ${r.error ?? "unknown error"}`, "messages");
  redirect(`/tenants/${tenantId}?sent=1#messages`);
}

export async function removeNoteAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = idOf(formData, "tenantId");
  const noteId = idOf(formData, "noteId");
  await inOrg(ctx, async (tx) => {
    const [gone] = await tx.update(schema.tenantNote).set({ deletedAt: new Date() }).where(and(eq(schema.tenantNote.id, noteId), eq(schema.tenantNote.tenantId, tenantId), isNull(schema.tenantNote.deletedAt))).returning({ body: schema.tenantNote.body });
    // The note that recorded a promise to pay takes the promise with it.
    if (gone && /^(Promised to pay by|A promis plata până la) /.test(gone.body)) await tx.update(schema.tenant).set({ promisedOn: null, promiseNote: null }).where(eq(schema.tenant.id, tenantId));
  });
  revalidatePath("/", "layout");
  redirect(`/tenants/${tenantId}?unnoted=1#history`);
}

/** Takes back a payment recorded by hand. One matched from the bank is undone in Bank, where its statement line is. */
export async function undoPaymentAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const tenantId = idOf(formData, "tenantId");
  const paymentId = idOf(formData, "paymentId");
  await inOrg(ctx, async (tx) => {
    const p = schema.payment;
    const [gone] = await tx.update(p).set({ deletedAt: new Date() })
      .where(and(eq(p.id, paymentId), eq(p.tenantId, tenantId), eq(p.source, "manual"), isNull(p.bankTransactionId), isNull(p.deletedAt))).returning({ id: p.id });
    if (gone) await tx.update(schema.paymentAllocation).set({ deletedAt: new Date() }).where(and(eq(schema.paymentAllocation.paymentId, gone.id), isNull(schema.paymentAllocation.deletedAt)));
  });
  revalidatePath("/", "layout");
  redirect(`/tenants/${tenantId}?undone=1#account`);
}
