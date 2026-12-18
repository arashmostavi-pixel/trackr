/** The buyer on an invoice, from what Trackr knows about a tenant. */
import { describe, expect, it } from "vitest";
import { buyerParty } from "../src/jobs/efactura";

const tenant = (address: string | null, kind = "company", taxId: string | null = "RO12345674", anafProfile: unknown = null) =>
  ({ name: "Tenant SRL", kind, taxId, address, anafProfile }) as never;

describe("buyer address", () => {
  it("splits a Bucharest address into street and sector", () => {
    expect(buyerParty(tenant("Str. Fictivă nr. 26, Sector 3, București"), null, null).address).toEqual({ street: "Str. Fictivă nr. 26", city: "SECTOR3", county: "RO-B", postal: null });
  });
  it("finds the town, county and postal code elsewhere", () => {
    expect(buyerParty(tenant("Str. Memorandumului 28, Cluj-Napoca, jud. Cluj, 400114"), null, null).address).toEqual({ street: "Str. Memorandumului 28", city: "Cluj-Napoca", county: "RO-CJ", postal: "400114" });
    expect(buyerParty(tenant("Bd. Unirii 5, Voluntari, Ilfov"), null, null).address).toMatchObject({ city: "Voluntari", county: "RO-IF" });
  });
  it("prefers the register's structured address for a company that was checked", () => {
    const facts = { cui: "12345674", street: "Str. Polonă, nr. 68", city: "SECTOR2", county: "RO-B", postal: "010505", vatPayer: false };
    expect(buyerParty(tenant("anything", "company", "12345674", facts), null, null)).toMatchObject({ vatRegistered: false, address: { street: "Str. Polonă, nr. 68", city: "SECTOR2" } });
  });
  it("invoices a private tenant at the rented flat, with no tax code", () => {
    const b = buyerParty(tenant(null, "natural_person", null), { name: "Dorobanți Residence", address: "Calea Dorobanților 120, Sector 1", city: "București" }, "A12");
    expect(b).toMatchObject({ cui: null, vatRegistered: false, address: { street: "Calea Dorobanților 120, ap. A12", city: "SECTOR1", county: "RO-B" } });
  });
});
