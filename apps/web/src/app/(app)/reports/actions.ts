"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { closeMonth, reopenMonth } from "@/lib/closing";
import { assertAdmin, assertWrite, requireCtx } from "@/lib/context";

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function closeMonthAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const month = String(formData.get("month") ?? "");
  if (!MONTH.test(month)) redirect("/reports");
  const back = formData.get("back") === "/month-end" ? "/month-end" : "/reports";
  const ok = await closeMonth(ctx, month);
  revalidatePath("/", "layout");
  redirect(`${back}?month=${month}&${ok ? "closed=1" : `error=${encodeURIComponent(ctx.locale === "ro" ? "Luna nu s-a încheiat încă sau este deja închisă." : "The month has not ended yet or is already closed.")}`}`);
}

export async function reopenMonthAction(formData: FormData) {
  const ctx = await requireCtx();
  assertAdmin(ctx);
  const month = String(formData.get("month") ?? "");
  if (!MONTH.test(month)) redirect("/reports");
  await reopenMonth(ctx, month);
  revalidatePath("/", "layout");
  redirect(`/reports?month=${month}&reopened=1`);
}
