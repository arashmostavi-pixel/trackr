"use server";

import { requireCtx } from "@/lib/context";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";

/** Only same-site paths: a form field must never decide where the browser is sent off-site. */
function safeBack(value: FormDataEntryValue | null, fallback = "/"): string {
  const s = typeof value === "string" ? value : "";
  return /^\/(?![\/\\])/.test(s) ? s : fallback;
}

export async function signOutAction() {
  await auth().api.signOut({ headers: await headers() });
  redirect("/sign-in");
}

export async function setLocaleAction(formData: FormData) {
  const locale = formData.get("locale") === "en" ? "en" : "ro";
  (await cookies()).set("trackr_locale", locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  redirect(safeBack(formData.get("back")));
}

/** Puts the setup checklist away in this browser. Import, loans and bank stay in the menu. */
export async function hideSetupAction() {
  const ctx = await requireCtx();
  (await cookies()).set("trackr_setup", `hidden-${ctx.orgId.slice(0, 8)}`, { path: "/", maxAge: 31_536_000, sameSite: "lax", httpOnly: true });
  redirect("/");
}
