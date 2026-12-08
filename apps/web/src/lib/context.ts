import { schema, type Tx, withOrg, withUser } from "@trackr/db";
import { addMonths, monthEnd, today } from "@trackr/domain";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";
import { db } from "./db";
import type { Locale } from "./i18n";

export type Role = (typeof schema.memberRole.enumValues)[number];

export interface Ctx {
  userId: string;
  userName: string;
  email: string;
  twoFactorEnabled: boolean;
  orgId: string;
  orgName: string;
  currency: string;
  /** VAT % on commercial leases that do not set their own rate. */
  commercialVatPct: number;
  role: Role;
  /** Viewers (investors, banks) can read everything in the organization and change nothing. */
  canWrite: boolean;
  canAdmin: boolean;
  locale: Locale;
  orgCount: number;
}

/** The signed-in user and their organization, or a redirect to the sign-in page. */
export const requireCtx = cache(async (): Promise<Ctx> => {
  const session = await auth().api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");
  const user = session.user as typeof session.user & { twoFactorEnabled?: boolean | null; locale?: string };
  const jar = await cookies();

  const memberships = await withUser(db(), user.id, (tx) => tx.select().from(schema.membership));
  const active = memberships.filter((m) => !m.deletedAt);
  if (active.length === 0) redirect("/no-organization");
  const wanted = jar.get("trackr_org")?.value;
  const membership = active.find((m) => m.orgId === wanted) ?? active[0]!;

  const [org] = await withOrg(db(), { orgId: membership.orgId, userId: user.id }, (tx) => tx.select().from(schema.organization));
  const cookieLocale = jar.get("trackr_locale")?.value;
  const locale: Locale = cookieLocale === "en" || cookieLocale === "ro" ? cookieLocale : org?.defaultLocale === "en" ? "en" : "ro";

  return {
    userId: user.id,
    userName: user.name,
    email: user.email,
    twoFactorEnabled: !!user.twoFactorEnabled,
    orgId: membership.orgId,
    orgName: org?.name ?? "",
    currency: org?.reportingCurrency ?? "EUR",
    commercialVatPct: Number(org?.commercialVatPct ?? 21),
    role: membership.role,
    canWrite: membership.role !== "viewer",
    canAdmin: membership.role === "owner" || membership.role === "asset_manager",
    locale,
    orgCount: active.length,
  };
});

/** Runs `fn` scoped to the signed-in user's organization. Every business query goes through here. */
export async function inOrg<T>(ctx: Pick<Ctx, "orgId" | "userId">, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withOrg(db(), { orgId: ctx.orgId, userId: ctx.userId }, fn);
}

export function assertWrite(ctx: Ctx) {
  if (!ctx.canWrite) throw new Error("Your role is read-only");
}

export function assertAdmin(ctx: Ctx) {
  if (!ctx.canAdmin) throw new Error("Only an owner or asset manager can do this");
}

export interface Period {
  asOf: string;
  compare: "yoy" | "qoq" | "none";
  compareDate: string | null;
}

/** As-of date and comparison from the URL: ?asOf=2026-11&compare=yoy. Defaults to today, year on year. */
export function readPeriod(sp: Record<string, string | string[] | undefined>): Period {
  const raw = typeof sp.asOf === "string" ? sp.asOf : "";
  const now = today();
  let asOf = now;
  if (/^\d{4}-\d{2}$/.test(raw)) asOf = monthEnd(`${raw}-01`) > now ? now : monthEnd(`${raw}-01`);
  else if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && raw <= now) asOf = raw;
  const c = sp.compare === "qoq" || sp.compare === "none" ? sp.compare : "yoy";
  return { asOf, compare: c, compareDate: c === "none" ? null : addMonths(asOf, c === "yoy" ? -12 : -3) };
}
