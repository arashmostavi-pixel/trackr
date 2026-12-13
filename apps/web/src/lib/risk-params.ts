import { DEFAULT_REFI, type RefiParams, STRESS_PRESETS, type StressParams } from "@trackr/domain";

type SP = Record<string, string | string[] | undefined>;

const one = (sp: SP, k: string) => {
  const v = sp[k];
  return Array.isArray(v) ? v[0] : v;
};
/** A percentage typed by a person ("1,5" or "1.5") as a fraction, clamped to a sane range. */
const pctOf = (raw: string | undefined, fallback: number, max: number) => {
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number(raw.replace(",", ".").replace("%", ""));
  return Number.isFinite(n) && n >= 0 && n <= max * 100 ? n / 100 : fallback;
};
const numOf = (raw: string | undefined, fallback: number, max: number) => {
  if (raw == null || raw.trim() === "") return fallback;
  const n = Number(raw.replace(",", ".").replace(/x$/i, ""));
  return Number.isFinite(n) && n > 0 && n <= max ? n : fallback;
};

export type StressKey = "moderate" | "severe" | "custom";

/** The refinancing assumptions and the stress scenario from the page address, with Trackr's defaults. */
export function riskParams(sp: SP): { refi: RefiParams; stressKey: StressKey; stress: StressParams; query: (over: Record<string, string>) => string } {
  const refi: RefiParams = {
    rateUp: pctOf(one(sp, "ru"), DEFAULT_REFI.rateUp, 0.1),
    maxLtv: pctOf(one(sp, "ml"), DEFAULT_REFI.maxLtv, 1),
    minIcr: numOf(one(sp, "mi"), DEFAULT_REFI.minIcr, 5),
    minDebtYield: pctOf(one(sp, "md"), DEFAULT_REFI.minDebtYield, 0.3),
  };
  const key = one(sp, "s");
  const stressKey: StressKey = key === "severe" || key === "custom" ? key : "moderate";
  const base = STRESS_PRESETS[stressKey === "severe" ? "severe" : "moderate"];
  const stress: StressParams = stressKey === "custom"
    ? { rentFall: pctOf(one(sp, "rf"), base.rentFall, 1), valueFall: pctOf(one(sp, "vf"), base.valueFall, 1), rateRise: pctOf(one(sp, "rr"), base.rateRise, 0.1), costRise: pctOf(one(sp, "cr"), base.costRise, 1) }
    : base;
  const query = (over: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const k of ["ru", "ml", "mi", "md", "s", "rf", "vf", "rr", "cr"]) {
      const v = one(sp, k);
      if (v) q.set(k, v);
    }
    for (const [k, v] of Object.entries(over)) {
      if (v === "") q.delete(k);
      else q.set(k, v);
    }
    const s = q.toString();
    return s ? `?${s}` : "";
  };
  return { refi, stressKey, stress, query };
}
