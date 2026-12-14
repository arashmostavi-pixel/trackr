/**
 * Runs every Ask Trackr tool against the demo organization and checks that what the AI would read
 * matches what the app shows: `pnpm --filter @trackr/web exec tsx e2e/ai-tools.ts`.
 */
import { strict as assert } from "node:assert";
import { computeDashboard, today } from "@trackr/domain";

const DEMO_ORG_ID = "00000000-0000-4000-8000-00000000d3e0";
const DEMO_USER_ID = "00000000-0000-4000-8000-00000000d3e1";
import type { Ctx } from "@/lib/context";
import { getDataset } from "@/lib/data";
import { TenantMask } from "@/lib/ai/mask";
import { pageContext, runTool, snapshot, TOOLS, toolEnv } from "@/lib/ai/tools";

const ctx = { orgId: DEMO_ORG_ID, userId: DEMO_USER_ID, orgName: "Carpathia Estates (demo)", currency: "EUR", locale: "en", role: "owner", canWrite: true, canAdmin: true, email: "demo@trackr.test" } as unknown as Ctx;

async function main() {
  for (const masked of [true, false]) {
    const env = await toolEnv(ctx, masked);
    const ds = await getDataset(ctx.orgId, ctx.userId, today());
    const dash = computeDashboard(ds);
    const pic = snapshot(env);
    assert.equal(pic.portfolio.value, Math.round(dash.portfolio.gav!), "snapshot value matches the dashboard");
    assert.equal(pic.properties.length, ds.properties.length);
    const big = ds.properties.find((p) => p.type === "office")!;
    const inputs: Record<string, Record<string, unknown>> = {
      property_detail: { property: big.name }, find: { text: big.name.slice(0, 5) }, tenant_detail: { tenant: masked ? TenantMask.labelOf(ds.leases[0]!.tenantId) : ds.leases[0]!.tenantName },
      scenario: { preset: "severe" }, monthly_pnl: { months: 6 }, optimisation: { repayCash: 1_000_000 },
    };
    for (const t of TOOLS) {
      const out = await runTool(env, t.name, inputs[t.name] ?? {});
      const json = JSON.stringify(out);
      assert.ok(!("error" in out), `${t.name}: ${json.slice(0, 200)}`);
      assert.ok(json.length < 80_000, `${t.name} output is ${json.length} characters`);
      if (masked) for (const l of ds.leases.slice(0, 40)) assert.ok(!json.includes(l.tenantName) || l.tenantName.length < 4, `${t.name} leaks a tenant name: ${l.tenantName}`);
      console.log(`${masked ? "masked" : "names "}  ${t.name.padEnd(18)} ${String(json.length).padStart(6)} chars`);
    }
    const sum = await runTool(env, "portfolio_summary", {});
    assert.equal(sum.value, Math.round(dash.portfolio.gav!));
    assert.equal(sum.loanToValue, `${(dash.portfolio.ltv! * 100).toFixed(1)}%`);
    const detail = await runTool(env, "property_detail", { property: big.name.toLowerCase() });
    assert.equal((detail.figures as { value: number }).value, Math.round(dash.properties.find((p) => p.id === big.id)!.kpis.gav!));
    assert.match(pageContext(env, `/properties/${big.id}`) ?? "", new RegExp(big.name));
    const m = new TenantMask(true, [{ id: "4f2a9c11-0000-0000-0000-000000000000", name: "Alfa Farm SRL" }]);
    assert.equal(m.hide("How much does alfa farm srl owe?"), "How much does Tenant 4F2A9C owe?");
    assert.equal(m.show("Tenant 4F2A9C owes 120 EUR."), "Alfa Farm SRL owes 120 EUR.");
    assert.equal(TenantMask.pending("Ask Tenant 4F2"), 10);
  }
  console.log("Ask Trackr tools read the same figures as the app");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
