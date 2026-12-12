/** Worked examples for the map helpers and the two heatmaps. */
import { describe, expect, it } from "vitest";
import { cityCentre, parseCoordinates, placeOf } from "../src/geo";
import { expiryStep, RISK_INDICATORS, riskLevel, riskValues } from "../src/risk";
import type { Kpis } from "../src/compute";

describe("coordinates", () => {
  it("reads a plain pair", () => {
    expect(parseCoordinates("44.4268, 26.1025")).toEqual({ lat: 44.4268, lng: 26.1025 });
    expect(parseCoordinates("(44.4268 26.1025)")).toEqual({ lat: 44.4268, lng: 26.1025 });
  });
  it("reads Google Maps links, preferring the pin over the view centre", () => {
    expect(parseCoordinates("https://www.google.com/maps/place/X/@44.47,26.08,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d44.4712345!4d26.0854321")).toEqual({ lat: 44.471235, lng: 26.085432 });
    expect(parseCoordinates("https://www.google.com/maps/@44.47,26.08,17z")).toEqual({ lat: 44.47, lng: 26.08 });
    expect(parseCoordinates("https://maps.google.com/?q=44.43,26.1")).toEqual({ lat: 44.43, lng: 26.1 });
  });
  it("refuses text that is not a position", () => {
    expect(parseCoordinates("Calea Victoriei 12")).toBeNull();
    expect(parseCoordinates("144.4, 26.1")).toBeNull();
    expect(parseCoordinates("0, 0")).toBeNull();
  });
  it("falls back to the city centre and says so", () => {
    expect(cityCentre("București")).toEqual({ lat: 44.4268, lng: 26.1025 });
    expect(cityCentre("Cluj Napoca")).toEqual({ lat: 46.7712, lng: 23.6236 });
    expect(placeOf({ latitude: null, longitude: null, city: "Iași" })).toEqual({ lat: 47.1585, lng: 27.6014, approximate: true });
    expect(placeOf({ latitude: "44.5", longitude: "26.2", city: "Iași" })).toEqual({ lat: 44.5, lng: 26.2, approximate: false });
    expect(placeOf({ latitude: null, longitude: null, city: "Nowhere" })).toBeNull();
  });
});

describe("risk heatmap", () => {
  const ind = (k: string) => RISK_INDICATORS.find((i) => i.key === k)!;
  it("empty space: 4% green, 5% ochre, 15% ochre, 16% red", () => {
    expect([0.04, 0.05, 0.15, 0.16].map((v) => riskLevel(ind("vacancy"), v))).toEqual(["good", "warn", "warn", "bad"]);
  });
  it("lease length: 3 years green, 2.9 ochre, 1.5 ochre, 1.4 red", () => {
    expect([3, 2.9, 1.5, 1.4].map((v) => riskLevel(ind("walt"), v))).toEqual(["good", "warn", "warn", "bad"]);
  });
  it("debt cover: 1.25x green, 1.2x ochre, 1.05x red", () => {
    expect([1.25, 1.2, 1.05].map((v) => riskLevel(ind("dscr"), v))).toEqual(["good", "warn", "bad"]);
  });
  it("a missing value is never green", () => {
    expect(riskLevel(ind("ltv"), null)).toBe("na");
  });
  it("late rent: (total 9,000 - 3,000 not yet 30 days late) / 120,000 a year = 5%", () => {
    const k = { occPhysical: 0.9, passingRent: 120_000, arrears: { total: 9000, d0_30: 3000, d31_60: 2000, d61_90: 1000, d90plus: 3000 }, waultExpiry: 2, ltv: null, dscr: null } as unknown as Kpis;
    const v = riskValues(k, true, 0.3, 0.45);
    expect(v.arrears).toBeCloseTo(0.05, 10);
    expect(v.vacancy).toBeCloseTo(0.1, 10);
    expect(riskLevel(ind("arrears"), v.arrears)).toBe("warn");
    expect(riskValues(k, false, null, null).arrears).toBeNull();
  });
  it("expiry shading steps: 0, <10%, <25%, <50%, more", () => {
    expect([0, 0.05, 0.1, 0.3, 0.5].map(expiryStep)).toEqual([0, 1, 2, 3, 4]);
  });
});
