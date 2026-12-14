"use server";

import { mergeShock } from "@trackr/domain";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { liquiditySettings, saveLiquiditySettings, saveScenarioList, savedScenarios } from "@/lib/analysis";
import { assertWrite, requireCtx } from "@/lib/context";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const pct = (f: FormData, k: string) => {
  const n = Number(str(f, k).replace(",", ".").replace("%", ""));
  return Number.isFinite(n) ? n / 100 : 0;
};
const amount = (f: FormData, k: string) => {
  const s = str(f, k).replace(/[\s€]|RON|EUR/gi, "");
  const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** Saves the custom scenario under a name, for the comparison. At most 8 are kept. */
export async function saveScenarioAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const name = str(formData, "name").slice(0, 80);
  if (!name) redirect(`/analysis/stress?error=${encodeURIComponent("Give the scenario a name.")}`);
  const shock = mergeShock({
    rent: pct(formData, "rent"), vacancy: pct(formData, "vac"), yieldShift: pct(formData, "yld"), value: pct(formData, "val"),
    rate: pct(formData, "rate"), costs: pct(formData, "cost"), fx: pct(formData, "fx"), topTenants: Number(str(formData, "top")) || 0,
  });
  const list = (await savedScenarios(ctx)).map((x) => ({ key: x.key, name: x.name.en, shock: x.shock }));
  if (list.length >= 8) redirect(`/analysis/scenarios?error=${encodeURIComponent("Eight scenarios are saved already. Delete one first.")}`);
  const key = `my-${randomBytes(4).toString("hex")}`;
  await saveScenarioList(ctx, [...list, { key, name, shock }]);
  revalidatePath("/analysis", "layout");
  redirect(`/analysis/scenarios?saved=1`);
}

export async function deleteScenarioAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const key = str(formData, "key");
  const list = (await savedScenarios(ctx)).filter((x) => x.key !== key).map((x) => ({ key: x.key, name: x.name.en, shock: x.shock }));
  await saveScenarioList(ctx, list);
  revalidatePath("/analysis", "layout");
  redirect("/analysis/scenarios?deleted=1");
}

/** Cash in the bank today and the minimum to keep, for the liquidity forecast. */
export async function saveLiquidityAction(formData: FormData) {
  const ctx = await requireCtx();
  assertWrite(ctx);
  const cur = await liquiditySettings(ctx);
  await saveLiquiditySettings(ctx, { ...cur, openingCash: Math.max(0, amount(formData, "openingCash")), minimumCash: Math.max(0, amount(formData, "minimumCash")), openingOn: new Date().toISOString().slice(0, 10) });
  revalidatePath("/analysis", "layout");
  const back = str(formData, "back");
  redirect(/^\/analysis\/liquidity(\?[\w=&%.-]*)?$/.test(back) ? back : "/analysis/liquidity");
}
