import { describe, expect, it } from "vitest";
import { composeReminder, mergeReminderSettings, planReminders, type ReminderCharge, type ReminderRecipient, stepOf } from "../src/reminders";

const s = mergeReminderSettings({ enabled: true, daysBefore: 5, onDueDay: true, overdueDays: [3, 10, 30] });
const charge = (id: string, due: string, open = 1000, tenantId = "t1"): ReminderCharge => ({ chargeId: id, tenantId, type: "rent", period: "12/2026", dueDate: due, open, currency: "RON", place: "Tower A 3.01" });
const people = (over: Partial<ReminderRecipient> = {}) =>
  new Map<string, ReminderRecipient>([["t1", { tenantId: "t1", tenantName: "Alfa SRL", language: "ro", reminders: true, emails: [{ contactId: "c1", email: "a@alfa.test", name: "Ana" }], ...over }]]);

describe("reminder steps", () => {
  it("follows the schedule around the due date", () => {
    expect(stepOf("2026-12-20", "2026-12-14", s)).toBeNull();
    expect(stepOf("2026-12-20", "2026-12-15", s)?.kind).toBe("due_soon");
    expect(stepOf("2026-12-20", "2026-12-20", s)?.kind).toBe("due_today");
    expect(stepOf("2026-12-20", "2026-12-22", s)?.kind).toBe("due_today");
    expect(stepOf("2026-12-20", "2026-12-23", s)).toMatchObject({ kind: "overdue", step: 0 });
    expect(stepOf("2026-12-20", "2027-01-05", s)).toMatchObject({ kind: "overdue", step: 1 });
    expect(stepOf("2026-12-20", "2027-02-01", s)).toMatchObject({ kind: "overdue", step: 2 });
  });
  it("drops the due-date step when it is off", () => {
    expect(stepOf("2026-12-20", "2026-12-20", { ...s, onDueDay: false })).toBeNull();
  });
});

describe("planReminders", () => {
  it("sends nothing when reminders are off", () => {
    expect(planReminders([charge("a", "2026-12-20")], people(), new Set(), "2026-12-16", { ...s, enabled: false })).toEqual([]);
  });
  it("groups a tenant's charges at one step into one email and remembers each charge", () => {
    const plan = planReminders([charge("a", "2026-12-20"), charge("b", "2026-12-18")], people(), new Set(), "2026-12-16", s);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ kind: "due_soon", keys: ["a:due_soon", "b:due_soon"] });
  });
  it("never sends the same step twice", () => {
    expect(planReminders([charge("a", "2026-12-20")], people(), new Set(["a:due_soon"]), "2026-12-17", s)).toEqual([]);
  });
  it("sends only the latest overdue step after a gap, never a backlog", () => {
    const plan = planReminders([charge("a", "2026-12-01")], people(), new Set(), "2026-12-14", s);
    expect(plan.map((p) => p.keys)).toEqual([["a:overdue:1"]]);
  });
  it("sends one email a day with everything late, whatever step each charge is at", () => {
    const plan = planReminders([charge("old", "2026-09-01"), charge("mid", "2026-11-20"), charge("new", "2026-12-18"), charge("soon", "2026-12-26")], people(), new Set(), "2026-12-22", s);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.kind).toBe("overdue");
    expect(plan[0]!.charges.map((c) => c.chargeId)).toEqual(["old", "mid", "new"]);
    expect(plan[0]!.keys).toEqual(expect.arrayContaining(["mid:overdue:2", "new:overdue:0"]));
  });
  it("skips small amounts, tenants without email or with reminders off, and stale arrears", () => {
    expect(planReminders([charge("a", "2026-12-20", 0.5)], people(), new Set(), "2026-12-16", s)).toEqual([]);
    expect(planReminders([charge("a", "2026-12-20")], people({ emails: [] }), new Set(), "2026-12-16", s)).toEqual([]);
    expect(planReminders([charge("a", "2026-12-20")], people({ reminders: false }), new Set(), "2026-12-16", s)).toEqual([]);
    expect(planReminders([charge("a", "2026-09-01")], people(), new Set(), "2026-12-14", s)).toEqual([]);
  });
});

describe("composeReminder", () => {
  it("writes a polite Romanian overdue email with the total and how to pay", () => {
    const m = composeReminder("overdue", [charge("a", "2026-12-01", 1200), charge("b", "2026-12-01", 300)], { tenantName: "Alfa SRL", language: "ro" }, "Carpathia", { paymentDetails: "IBAN RO49 AAAA 1B31 0075 9384 0000", signature: "" }, "2026-12-14");
    expect(m.subject).toContain("Plată restantă");
    expect(m.text).toContain("13 zile");
    expect(m.text).toContain("IBAN RO49");
    expect(m.text).toContain("Dacă ați efectuat deja plata");
    expect(m.total).toBe(1500);
    expect(m.html).not.toContain("<script");
  });
  it("escapes tenant text in the HTML version", () => {
    const m = composeReminder("due_soon", [charge("a", "2026-12-20")], { tenantName: "<b>X</b>", language: "en" }, "Org", { paymentDetails: "", signature: "" }, "2026-12-16");
    expect(m.html).toContain("&lt;b&gt;X&lt;/b&gt;");
    expect(m.subject).toMatch(/^Reminder:/);
  });
});
