"use server";

import { schema } from "@trackr/db";
import { mergeReminderSettings } from "@trackr/domain";
import { REMINDER_SETTING_KEY, runRemindersForOrg } from "@trackr/domain/mail";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertAdmin, inOrg, requireCtx } from "@/lib/context";
import { db } from "@/lib/db";
import { getMailer } from "@/lib/mail";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Saves when reminders go out and what they say. Owners and asset managers only. */
export async function saveReminderSettingsAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const s = mergeReminderSettings({
    enabled: formData.get("enabled") === "on",
    daysBefore: Number(str(formData, "daysBefore") || 0),
    onDueDay: formData.get("onDueDay") === "on",
    overdueDays: str(formData, "overdueDays").split(/[\s,;]+/).filter(Boolean).map(Number),
    minAmount: Number(str(formData, "minAmount").replace(",", ".") || 0),
    paymentDetails: str(formData, "paymentDetails"),
    replyTo: str(formData, "replyTo"),
    signature: str(formData, "signature"),
  });
  if (s.replyTo && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(s.replyTo)) redirect(`/tenants/reminders?error=${encodeURIComponent("The reply-to address does not look right.")}`);
  await inOrg(ctx, (tx) =>
    tx.insert(schema.orgSetting).values({ orgId: ctx.orgId, key: REMINDER_SETTING_KEY, value: s })
      .onConflictDoUpdate({ target: [schema.orgSetting.orgId, schema.orgSetting.key], set: { value: s, deletedAt: null } }),
  );
  revalidatePath("/tenants", "layout");
  redirect("/tenants/reminders?saved=1");
}

/** Sends today's due reminders for this organization now, instead of waiting for the hourly check. */
export async function runRemindersNowAction() {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const m = getMailer();
  if (!m) redirect(`/tenants/reminders?error=${encodeURIComponent("Email is not set up on this server.")}`);
  const r = await runRemindersForOrg(db(), ctx.orgId, m!);
  revalidatePath("/tenants", "layout");
  redirect(`/tenants/reminders?ran=${r.filter((x) => x.status === "sent").length}&failed=${r.filter((x) => x.status === "failed").length}`);
}
