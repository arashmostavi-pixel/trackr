"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiSettings, saveAiSettings } from "@/lib/ai";
import { assertAdmin, requireCtx } from "@/lib/context";

/** Switches Ask Trackr on or off for the organization. Owners and asset managers only. */
export async function saveAiAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const on = formData.get("enabled") === "on";
  const cur = await aiSettings(ctx);
  await saveAiSettings(ctx, {
    enabled: on,
    maskTenants: formData.get("maskTenants") === "on",
    enabledBy: on ? (cur.enabled ? cur.enabledBy : ctx.email) : null,
    enabledOn: on ? (cur.enabled ? cur.enabledOn : new Date().toISOString().slice(0, 10)) : null,
  });
  revalidatePath("/analysis/ask");
  redirect("/analysis/ask?saved=1");
}
