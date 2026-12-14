"use client";

import { BarChart, LineChart, PieChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { useEffect, useRef, useState } from "react";
import { cssColor } from "@/lib/css-color";
import { whenIdle } from "@/lib/idle";
import { onThemeChange } from "./theme-toggle";

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, SVGRenderer]);

const FONT = '"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

/** Chart colours come from the stylesheet, so charts follow the light or dark theme. */
function colours() {
  const v = (n: string) => cssColor(n);
  return {
    accent: v("--c-1"), teal: v("--c-2"), amber: v("--c-3"), violet: v("--c-4"), ink: v("--ink-2"), line: v("--line"), grid: v("--line-2"), panel: v("--panel"),
    rent: v("--c-rent"), opex: v("--c-opex"), inflow: v("--c-in"), debt: v("--c-debt"), capex: v("--c-capex"), brk: v("--c-brk"),
    palette: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => v(`--c-${i}`)),
    tipBg: v("--panel"), tipInk: v("--ink"), tipLine: v("--line"),
  };
}
type Colours = ReturnType<typeof colours>;

export type ChartSpec =
  | { kind: "pnl"; months: string[]; noi: number[]; budget: (number | null)[]; rent: number[]; opex: number[]; labels: { noi: string; budget: string; rent: string; opex: string } }
  | { kind: "expiry"; labels: string[]; expiry: number[]; brk: number[]; names: { expiry: string; brk: string } }
  | { kind: "cashflow"; months: string[]; inflow: number[]; opex: number[]; debt: number[]; capex: number[]; net: number[]; labels: { inflow: string; opex: string; debt: string; capex: string; net: string } }
  | { kind: "ladder"; years: string[]; principal: number[]; label: string }
  | { kind: "donut"; items: { name: string; value: number }[] }
  | { kind: "cashline"; months: string[]; cash: number[]; net: number[]; minimum: number | null; labels: { cash: string; net: string; minimum: string } }
  | { kind: "tornado"; labels: string[]; down: number[]; up: (number | null)[]; names: { down: string; up: string } }
  | { kind: "waterfall"; labels: string[]; values: number[]; totals: boolean[] }
  | { kind: "bars"; labels: string[]; series: { name: string; values: number[] }[]; format?: "money" | "pct" };

function compact(locale: string, currency: string) {
  const f = new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 });
  return (v: number) => f.format(v);
}

function build(spec: ChartSpec, locale: string, currency: string, C: Colours, width = 800): echarts.EChartsCoreOption {
  const money = compact(locale, currency);
  const pct = (v: number) => `${(v * 100).toFixed(0)}%`;
  const axis = { axisLine: { lineStyle: { color: C.line } }, axisTick: { show: false }, axisLabel: { color: C.ink, fontSize: 11, fontWeight: 500 } };
  const yMoney = { type: "value", splitLine: { lineStyle: { color: C.grid } }, axisLabel: { color: C.ink, fontSize: 11, fontWeight: 500, formatter: money } };
  const base = {
    animation: false,
    textStyle: { fontFamily: FONT },
    // Narrow charts: the legend wraps to two or three lines, so the plot starts lower.
    grid: { left: 8, right: 12, top: width < 420 ? 74 : width < 640 ? 52 : 30, bottom: 4, containLabel: true },
    legend: { top: 0, left: 0, right: 0, itemWidth: 10, itemHeight: 10, itemGap: 18, icon: "rect", textStyle: { color: C.ink, fontSize: 12, fontWeight: 500, fontFamily: FONT } },
    tooltip: { trigger: "axis", confine: true, backgroundColor: C.tipBg, borderColor: C.tipLine, textStyle: { fontSize: 12, fontWeight: 500, color: C.tipInk }, valueFormatter: (v: unknown) => (typeof v === "number" ? money(v) : "–") },
  };
  switch (spec.kind) {
    case "pnl":
      return {
        ...base,
        xAxis: { type: "category", data: spec.months, ...axis },
        yAxis: yMoney,
        series: [
          { name: spec.labels.rent, type: "bar", stack: "a", data: spec.rent, itemStyle: { color: C.rent }, barMaxWidth: 14 },
          { name: spec.labels.opex, type: "bar", stack: "b", data: spec.opex.map((v) => -v), itemStyle: { color: C.opex }, barMaxWidth: 14 },
          { name: spec.labels.noi, type: "line", data: spec.noi, symbol: "none", lineStyle: { width: 2.2, color: C.accent }, itemStyle: { color: C.accent } },
          { name: spec.labels.budget, type: "line", data: spec.budget, symbol: "none", lineStyle: { width: 1.5, type: "dashed", color: C.ink }, itemStyle: { color: C.ink } },
        ],
      };
    case "expiry":
      return {
        ...base,
        tooltip: { ...base.tooltip, valueFormatter: (v: unknown) => (typeof v === "number" ? pct(v) : "–") },
        xAxis: { type: "category", data: spec.labels, ...axis },
        yAxis: { ...yMoney, axisLabel: { color: C.ink, fontSize: 11, fontWeight: 500, formatter: pct } },
        series: [
          { name: spec.names.expiry, type: "bar", data: spec.expiry, itemStyle: { color: C.accent, borderRadius: [2, 2, 0, 0] }, barMaxWidth: 26, label: { show: true, position: "top", fontSize: 11, fontWeight: 500, color: C.ink, formatter: (p: { value: number }) => pct(p.value) } },
          { name: spec.names.brk, type: "bar", data: spec.brk, itemStyle: { color: C.brk, borderRadius: [2, 2, 0, 0] }, barMaxWidth: 26 },
        ],
      };
    case "cashflow":
      return {
        ...base,
        xAxis: { type: "category", data: spec.months, ...axis },
        yAxis: yMoney,
        series: [
          { name: spec.labels.inflow, type: "bar", stack: "x", data: spec.inflow, itemStyle: { color: C.inflow }, barMaxWidth: 22 },
          { name: spec.labels.opex, type: "bar", stack: "x", data: spec.opex.map((v) => -v), itemStyle: { color: C.opex }, barMaxWidth: 22 },
          { name: spec.labels.debt, type: "bar", stack: "x", data: spec.debt.map((v) => -v), itemStyle: { color: C.debt }, barMaxWidth: 22 },
          { name: spec.labels.capex, type: "bar", stack: "x", data: spec.capex.map((v) => -v), itemStyle: { color: C.capex }, barMaxWidth: 22 },
          { name: spec.labels.net, type: "line", data: spec.net, symbolSize: 5, lineStyle: { width: 2.2, color: C.ink }, itemStyle: { color: C.ink } },
        ],
      };
    case "ladder":
      return {
        ...base,
        legend: { show: false },
        grid: { ...base.grid, top: 14 },
        xAxis: { type: "category", data: spec.years, ...axis },
        yAxis: yMoney,
        series: [{ name: spec.label, type: "bar", data: spec.principal, itemStyle: { color: C.violet, borderRadius: [2, 2, 0, 0] }, barMaxWidth: 30, label: { show: true, position: "top", fontSize: 11, fontWeight: 500, color: C.ink, formatter: (p: { value: number }) => (p.value === Math.max(...spec.principal) ? money(p.value) : "") } }],
      };
    case "cashline":
      return {
        ...base,
        xAxis: { type: "category", data: spec.months, ...axis },
        yAxis: yMoney,
        series: [
          { name: spec.labels.net, type: "bar", data: spec.net.map((v) => ({ value: v, itemStyle: { color: v < 0 ? C.opex : C.inflow } })), barMaxWidth: 16 },
          { name: spec.labels.cash, type: "line", data: spec.cash, symbol: "none", lineStyle: { width: 2.4, color: C.accent }, itemStyle: { color: C.accent } },
          ...(spec.minimum != null ? [{ name: spec.labels.minimum, type: "line", data: spec.months.map(() => spec.minimum), symbol: "none", lineStyle: { width: 1.4, type: "dashed", color: C.ink }, itemStyle: { color: C.ink } }] : []),
        ],
      };
    case "tornado":
      return {
        ...base,
        grid: { ...base.grid, top: 30, left: 8 },
        tooltip: { ...base.tooltip, trigger: "axis", axisPointer: { type: "shadow" } },
        yAxis: { type: "category", data: spec.labels, inverse: true, ...axis, axisLabel: { ...axis.axisLabel, width: 190, overflow: "truncate" } },
        xAxis: { ...yMoney, type: "value" },
        series: [
          { name: spec.names.down, type: "bar", stack: "t", data: spec.down, itemStyle: { color: C.opex }, barMaxWidth: 16 },
          { name: spec.names.up, type: "bar", stack: "t", data: spec.up, itemStyle: { color: C.inflow }, barMaxWidth: 16 },
        ],
      };
    case "waterfall": {
      // A bridge: invisible bars carry each step from where the last one ended.
      let run = 0;
      const lift: number[] = [], up: (number | string)[] = [], down: (number | string)[] = [], total: (number | string)[] = [];
      spec.values.forEach((v, i) => {
        if (spec.totals[i]) { lift.push(0); total.push(v); up.push("-"); down.push("-"); run = v; return; }
        const next = run + v;
        lift.push(Math.min(run, next));
        up.push(v >= 0 ? v : "-");
        down.push(v < 0 ? -v : "-");
        total.push("-");
        run = next;
      });
      return {
        ...base,
        legend: { show: false },
        grid: { ...base.grid, top: 14 },
        tooltip: { ...base.tooltip, formatter: (ps: { seriesName: string; name: string; value: number | string }[]) => { const p = ps.find((x) => x.seriesName !== "lift" && x.value !== "-"); if (!p) return ""; const i = spec.labels.indexOf(p.name); return `${p.name}: ${money(spec.values[i]!)}`; } },
        xAxis: { type: "category", data: spec.labels, ...axis, axisLabel: { ...axis.axisLabel, interval: 0, width: 90, overflow: "break" } },
        yAxis: yMoney,
        series: [
          { name: "lift", type: "bar", stack: "w", data: lift, itemStyle: { color: "transparent" }, silent: true, barMaxWidth: 34 },
          { name: "total", type: "bar", stack: "w", data: total, itemStyle: { color: C.accent }, barMaxWidth: 34 },
          { name: "up", type: "bar", stack: "w", data: up, itemStyle: { color: C.inflow }, barMaxWidth: 34 },
          { name: "down", type: "bar", stack: "w", data: down, itemStyle: { color: C.opex }, barMaxWidth: 34 },
        ],
      };
    }
    case "bars": {
      const fmt = spec.format === "pct" ? pct : money;
      return {
        ...base,
        color: C.palette,
        tooltip: { ...base.tooltip, valueFormatter: (v: unknown) => (typeof v === "number" ? fmt(v) : "–") },
        xAxis: { type: "category", data: spec.labels, ...axis, axisLabel: { ...axis.axisLabel, interval: 0, width: 96, overflow: "break" } },
        yAxis: { ...yMoney, axisLabel: { ...yMoney.axisLabel, formatter: fmt } },
        series: spec.series.map((x) => ({ name: x.name, type: "bar", data: x.values, barMaxWidth: 26 })),
      };
    }
    case "donut":
      return {
        animation: false,
        textStyle: { fontFamily: FONT },
        color: C.palette,
        tooltip: { trigger: "item", confine: true, backgroundColor: C.tipBg, borderColor: C.tipLine, textStyle: { fontSize: 12, fontWeight: 500, color: C.tipInk }, formatter: (p: { name: string; percent: number }) => `${p.name}: ${p.percent.toFixed(1)}%` },
        legend: { orient: "vertical", right: 0, top: "middle", itemWidth: 10, itemHeight: 10, icon: "rect", textStyle: { color: C.ink, fontSize: 12, fontWeight: 500, fontFamily: FONT } },
        series: [{ type: "pie", radius: ["52%", "80%"], center: ["30%", "50%"], label: { show: false }, data: spec.items, itemStyle: { borderColor: C.panel, borderWidth: 2 } }],
      };
  }
}

export function Chart({ spec, locale, currency, height = 240 }: { spec: ChartSpec; locale: string; currency: string; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick((n) => n + 1)), []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let chart: ReturnType<typeof echarts.init> | null = null;
    let ro: ResizeObserver | null = null;
    const beforePrint = () => chart?.resize();
    // Each chart is drawn in its own idle moment after the page paints, so several charts
    // never stall a frame together.
    const cancel = whenIdle(() => {
      chart = echarts.init(el, undefined, { renderer: "svg" });
      chart.setOption(build(spec, locale, currency, colours(), el.clientWidth));
      ro = new ResizeObserver(() => chart?.resize());
      ro.observe(el);
      window.addEventListener("beforeprint", beforePrint);
    });
    return () => {
      cancel();
      window.removeEventListener("beforeprint", beforePrint);
      ro?.disconnect();
      chart?.dispose();
    };
  }, [spec, locale, currency, themeTick]);
  return <div ref={ref} style={{ width: "100%", height }} role="img" aria-label={spec.kind} />;
}
