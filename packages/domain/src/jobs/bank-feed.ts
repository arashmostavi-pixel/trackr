import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Db, schema, type Tx, withOrg } from "@trackr/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { withoutDoubles } from "@trackr/importer";
import { bankFromIban, foldText, normaliseIban } from "../banking";
import { today } from "../dates";
import { openSecret, sealSecret } from "./anaf";
import { autoConfirm } from "./bank";

/**
 * Live bank transactions through open banking (PSD2), using Enable Banking as the licensed
 * provider. The account holder approves access at their own bank; Trackr never sees the bank
 * password and can only read. Approval lasts up to 180 days, then it is given again.
 *
 * API: https://enablebanking.com/docs/api/reference/. Each call carries a short-lived JWT signed
 * with the application's private key. Background reads are limited to about four a day by many
 * banks, so Trackr syncs every six hours; a sync a person asks for carries their IP address and
 * browser, as the API requires, and does not count towards that limit.
 */
export interface FeedEnv { appId: string; key: string; apiUrl: string; redirectUri: string; configured: boolean; problem: string | null }

export function feedEnv(env: Record<string, string | undefined> = process.env): FeedEnv {
  const app = (env.APP_URL || env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/$/, "");
  const appId = env.ENABLEBANKING_APP_ID || "";
  let key = "";
  let problem: string | null = null;
  try {
    const raw = env.ENABLEBANKING_PRIVATE_KEY || (env.ENABLEBANKING_KEY_FILE ? readFileSync(env.ENABLEBANKING_KEY_FILE, "utf8") : "");
    key = raw.includes("BEGIN") ? raw.replace(/\\n/g, "\n") : raw ? Buffer.from(raw, "base64").toString("utf8") : "";
    if (key) createPrivateKey(key);
  } catch {
    key = "";
    problem = "ENABLEBANKING_PRIVATE_KEY is not a readable private key (.pem)";
  }
  return { appId, key, problem, apiUrl: (env.ENABLEBANKING_API_URL || "https://api.enablebanking.com").replace(/\/$/, ""), redirectUri: env.ENABLEBANKING_REDIRECT_URI || `${app}/api/bank/callback`, configured: !!appId && !!key };
}

export function feedToken(env: FeedEnv, now = Math.floor(Date.now() / 1000)): string {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${b({ typ: "JWT", alg: "RS256", kid: env.appId })}.${b({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 })}`;
  return `${body}.${sign("RSA-SHA256", Buffer.from(body), env.key).toString("base64url")}`;
}

export { withoutDoubles };

export class FeedError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: string | null) { super(message); }
  get expired() { return this.code === "EXPIRED_SESSION" || this.code === "CLOSED_SESSION" || this.code === "REVOKED_SESSION"; }
}

/** The person at the screen, when there is one: lets a sync they ask for go beyond the background limit. */
export interface Psu { ip: string; userAgent: string }

async function call<T>(env: FeedEnv, method: "GET" | "POST" | "DELETE", path: string, body?: object, psu?: Psu | null): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${env.apiUrl}${path}`, {
      method, signal: AbortSignal.timeout(45_000), body: body ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${feedToken(env)}`, ...(body ? { "Content-Type": "application/json" } : {}), ...(psu ? { "Psu-Ip-Address": psu.ip, "Psu-User-Agent": psu.userAgent } : {}) },
    });
  } catch (err) {
    throw new FeedError(`The bank connection service could not be reached (${err instanceof Error ? err.message : String(err)})`, null, null);
  }
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok) throw new FeedError(json.message || `The bank connection service answered ${res.status}`, res.status, json.error ?? null);
  return json;
}

// ---------------------------------------------------------------- banks and consent

export interface FeedBank { name: string; country: string; psuTypes: string[]; maxDays: number }
let bankCache: { at: number; url: string; banks: FeedBank[] } | null = null;

export async function listBanks(country = "RO", env = feedEnv()): Promise<FeedBank[]> {
  if (bankCache && bankCache.url === env.apiUrl && Date.now() - bankCache.at < 12 * 3_600_000) return bankCache.banks;
  const r = await call<{ aspsps?: { name: string; country: string; psu_types?: string[]; maximum_consent_validity?: number }[] }>(env, "GET", `/aspsps?country=${country}&service=AIS`);
  const banks = (r.aspsps ?? []).map((a) => ({ name: a.name, country: a.country, psuTypes: a.psu_types ?? ["business"], maxDays: Math.max(1, Math.floor((a.maximum_consent_validity ?? 180 * 86_400) / 86_400)) }));
  bankCache = { at: Date.now(), url: env.apiUrl, banks };
  return banks;
}

/** Asks the provider for the bank's approval page. */
export async function startConsent(o: { bank: FeedBank; state: string; language: string }, env = feedEnv()): Promise<string> {
  // A little under the bank's maximum, so clock differences do not make the request invalid.
  const until = new Date(Date.now() + Math.min(o.bank.maxDays, 180) * 86_400_000 - 3_600_000).toISOString();
  const r = await call<{ url: string }>(env, "POST", "/auth", {
    access: { valid_until: until, balances: true, transactions: true }, aspsp: { name: o.bank.name, country: o.bank.country }, state: o.state, redirect_url: env.redirectUri,
    psu_type: o.bank.psuTypes.includes("business") ? "business" : "personal", language: o.language,
  });
  return r.url;
}

export const FEED_CONNECTOR = "enablebanking";
interface FeedConfig { bank: string; country: string; validUntil: string; connectedBy: string | null; connectedAt: string; accounts: string[]; lastSyncAt: string | null; lastTryAt: string | null; lastError: string | null }
interface FeedSecret { sessionId: string; accounts: { bankAccountId: string; uid: string }[] }
export interface Feed extends FeedConfig { id: string; status: "active" | "paused" | "error"; daysLeft: number }

interface SessionReply { session_id: string; aspsp: { name: string; country: string }; access: { valid_until: string }; accounts: { uid: string; name?: string; currency?: string; account_id?: { iban?: string } }[] }

export async function listFeeds(tx: Tx): Promise<Feed[]> {
  const rows = await tx.select().from(schema.connection).where(and(eq(schema.connection.connectorKey, FEED_CONNECTOR), isNull(schema.connection.deletedAt))).orderBy(schema.connection.createdAt);
  return rows.map((c) => { const cfg = c.config as FeedConfig; return { ...cfg, id: c.id, status: c.status, daysLeft: Math.floor((Date.parse(cfg.validUntil) - Date.now()) / 86_400_000) }; });
}

async function readSecret(tx: Tx, connectionId: string): Promise<FeedSecret | null> {
  const [s] = await tx.select().from(schema.connectionSecret).where(and(eq(schema.connectionSecret.connectionId, connectionId), isNull(schema.connectionSecret.deletedAt)));
  try { return s ? (JSON.parse(openSecret(s.ciphertext)) as FeedSecret) : null; } catch { return null; }
}

/** Finishes the approval: stores the session, adds the accounts it opened, and replaces an older approval for them. */
export async function finishConsent(tx: Tx, who: { orgId: string; userId: string | null; name: string | null }, code: string, env = feedEnv()): Promise<{ connectionId: string; accounts: number }> {
  const s = await call<SessionReply>(env, "POST", "/sessions", { code });
  const usable = s.accounts.filter((a) => a.account_id?.iban && a.uid);
  if (!usable.length) throw new FeedError("The bank shared no account with an IBAN. Choose at least one current account when approving.", null, null);
  const config: FeedConfig = { bank: s.aspsp.name, country: s.aspsp.country, validUntil: s.access.valid_until, connectedBy: who.name, connectedAt: new Date().toISOString(), accounts: [], lastSyncAt: null, lastTryAt: null, lastError: null };
  const [c] = await tx.insert(schema.connection).values({ orgId: who.orgId, connectorKey: FEED_CONNECTOR, status: "active", credentialsRef: "connection_secret", config, createdBy: who.userId }).returning({ id: schema.connection.id });
  const entities = await tx.select().from(schema.legalEntity).where(isNull(schema.legalEntity.deletedAt));
  const linked: FeedSecret["accounts"] = [];
  const old = new Set<string>();
  for (const a of usable) {
    const iban = normaliseIban(a.account_id!.iban);
    const currency = /^[A-Z]{3}$/.test(a.currency ?? "") && a.currency !== "XXX" ? a.currency! : "RON";
    const [hit] = await tx.select().from(schema.bankAccount).where(eq(schema.bankAccount.iban, iban));
    let id = hit?.id;
    if (hit) {
      if (hit.connectionId) old.add(hit.connectionId);
      await tx.update(schema.bankAccount).set({ connectionId: c!.id, deletedAt: null, bank: hit.bank ?? s.aspsp.name }).where(eq(schema.bankAccount.id, hit.id));
    } else {
      const [n] = await tx.insert(schema.bankAccount).values({
        orgId: who.orgId, iban, currency, bank: bankFromIban(iban) ?? s.aspsp.name, name: a.name?.slice(0, 80) || null, connectionId: c!.id,
        legalEntityId: entities.find((e) => normaliseIban(e.iban) === iban)?.id ?? null,
      }).returning({ id: schema.bankAccount.id });
      id = n!.id;
    }
    linked.push({ bankAccountId: id!, uid: a.uid });
    config.accounts.push(iban);
  }
  await tx.insert(schema.connectionSecret).values({ orgId: who.orgId, connectionId: c!.id, ciphertext: sealSecret(JSON.stringify({ sessionId: s.session_id, accounts: linked } satisfies FeedSecret)) });
  await tx.update(schema.connection).set({ config }).where(eq(schema.connection.id, c!.id));
  // An older approval is dropped once none of its accounts rely on it.
  for (const id of old) {
    const [left] = await tx.select({ id: schema.bankAccount.id }).from(schema.bankAccount).where(and(eq(schema.bankAccount.connectionId, id), isNull(schema.bankAccount.deletedAt))).limit(1);
    if (!left) await disconnectFeed(tx, id, env);
  }
  return { connectionId: c!.id, accounts: linked.length };
}

/** Ends the approval at the bank and forgets it. Accounts and transactions stay. */
export async function disconnectFeed(tx: Tx, connectionId: string, env = feedEnv()): Promise<void> {
  const secret = await readSecret(tx, connectionId);
  if (secret && env.configured) await call(env, "DELETE", `/sessions/${encodeURIComponent(secret.sessionId)}`).catch(() => undefined);
  const now = new Date();
  await tx.update(schema.connectionSecret).set({ deletedAt: now, ciphertext: "removed" }).where(eq(schema.connectionSecret.connectionId, connectionId));
  await tx.update(schema.bankAccount).set({ connectionId: null }).where(eq(schema.bankAccount.connectionId, connectionId));
  await tx.update(schema.connection).set({ deletedAt: now, status: "paused" }).where(eq(schema.connection.id, connectionId));
}

// ---------------------------------------------------------------- transactions

interface RawTx {
  entry_reference?: string | null; status?: string; credit_debit_indicator?: string; booking_date?: string | null; value_date?: string | null; transaction_date?: string | null;
  transaction_amount: { amount: string; currency: string }; remittance_information?: string[] | null; note?: string | null; reference_number?: string | null;
  creditor?: { name?: string | null } | null; debtor?: { name?: string | null } | null; creditor_account?: { iban?: string | null } | null; debtor_account?: { iban?: string | null } | null;
}
export interface FeedLine { externalId: string; bookedOn: string; amount: number; currency: string; counterpartyName: string | null; counterpartyIban: string | null; reference: string | null }

/** Booked transactions only. The id is the bank's own reference; without one, a fingerprint of the line. */
export function parseFeed(rows: RawTx[]): FeedLine[] {
  const seen = new Map<string, number>();
  const out: FeedLine[] = [];
  for (const r of rows) {
    const on = r.booking_date ?? r.transaction_date ?? r.value_date;
    const value = Math.abs(Number(r.transaction_amount?.amount));
    if ((r.status && r.status !== "BOOK") || !on || !value) continue;
    const out_ = r.credit_debit_indicator === "DBIT";
    const line = {
      bookedOn: on.slice(0, 10), amount: Math.round((out_ ? -value : value) * 100) / 100, currency: r.transaction_amount.currency,
      counterpartyName: (out_ ? r.creditor : r.debtor)?.name?.trim() || null, counterpartyIban: normaliseIban((out_ ? r.creditor_account : r.debtor_account)?.iban) || null,
      reference: [...(r.remittance_information ?? []), r.note, r.reference_number].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 500) || null,
    };
    const print = r.entry_reference || createHash("sha1").update([line.bookedOn, line.amount, line.currency, foldText(line.reference ?? ""), foldText(line.counterpartyName ?? ""), line.counterpartyIban ?? ""].join("|")).digest("hex").slice(0, 32);
    // Two identical lines without a reference are two transactions; a repeated reference is the same one.
    const k = seen.get(print) ?? 0;
    seen.set(print, k + 1);
    if (r.entry_reference && k > 0) continue;
    out.push({ ...line, externalId: `eb:${print}${k ? `#${k}` : ""}` });
  }
  return out;
}

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);

async function fetchLines(env: FeedEnv, uid: string, from: string, first: boolean, psu?: Psu | null): Promise<FeedLine[]> {
  const read = async (since: string, longest: boolean) => {
    const rows: RawTx[] = [];
    let next: string | null | undefined;
    for (let page = 0; page < 200; page++) {
      const q = new URLSearchParams({ date_from: since, ...(longest ? { strategy: "longest" } : {}), ...(next ? { continuation_key: next } : {}) });
      const r = await call<{ transactions?: RawTx[]; continuation_key?: string | null }>(env, "GET", `/accounts/${encodeURIComponent(uid)}/transactions?${q}`, undefined, psu);
      rows.push(...(r.transactions ?? []));
      next = r.continuation_key;
      if (!next) break;
    }
    return rows;
  };
  let rows: RawTx[];
  try {
    rows = await read(from, first);
  } catch (err) {
    // Some banks refuse dates before the account existed or older than 90 days: ask for less.
    if (!first || !(err instanceof FeedError) || err.expired || err.status === 429 || err.status == null) throw err;
    rows = await read(daysAgo(89), false);
  }
  return parseFeed(rows).filter((l) => l.bookedOn >= from);
}

export interface SyncResult { added: number; confirmed: number; error: string | null }

/** Brings one connection up to date: new transactions, balances, then the matches that need no one. */
export async function syncFeed(tx: Tx, orgId: string, connectionId: string, psu?: Psu | null, env = feedEnv()): Promise<SyncResult> {
  // One sync at a time per connection.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${connectionId}))`);
  const [c] = await tx.select().from(schema.connection).where(and(eq(schema.connection.id, connectionId), isNull(schema.connection.deletedAt)));
  if (!c) return { added: 0, confirmed: 0, error: "This connection no longer exists." };
  const cfg = c.config as FeedConfig;
  const secret = await readSecret(tx, connectionId);
  let added = 0;
  let error: string | null = secret ? null : "The stored approval cannot be read. Connect the bank again.";
  let status: "active" | "error" = secret ? "active" : "error";
  for (const a of secret?.accounts ?? []) {
    const [acc] = await tx.select().from(schema.bankAccount).where(and(eq(schema.bankAccount.id, a.bankAccountId), eq(schema.bankAccount.connectionId, connectionId), isNull(schema.bankAccount.deletedAt)));
    if (!acc) continue;
    try {
      const first = !cfg.lastSyncAt;
      const from = first ? daysAgo(365) : daysAgo(Math.ceil((Date.now() - Date.parse(cfg.lastSyncAt!)) / 86_400_000) + 7);
      const lines = await fetchLines(env, a.uid, from, first, psu);
      const stored = (await tx.execute<{ external_id: string; booked_on: string; amount: number }>(sql`select external_id, booked_on::text, amount::float8 from bank_transaction where bank_account_id = ${acc.id}::uuid and booked_on >= ${from}::date`)).rows
        .map((r) => ({ externalId: r.external_id, bookedOn: r.booked_on, amount: r.amount }));
      const fresh = withoutDoubles(lines, stored);
      for (let i = 0; i < fresh.length; i += 500)
        added += (await tx.insert(schema.bankTransaction).values(fresh.slice(i, i + 500).map((l) => ({ ...l, orgId, bankAccountId: acc.id, amount: l.amount.toFixed(2) }))).onConflictDoNothing().returning({ id: schema.bankTransaction.id })).length;
      const b = await call<{ balances?: { balance_type?: string; balance_amount: { amount: string; currency: string } }[] }>(env, "GET", `/accounts/${encodeURIComponent(a.uid)}/balances`, undefined, psu).catch(() => null);
      const pick = ["CLAV", "ITAV", "CLBD", "ITBD", "XPCD"].map((t) => b?.balances?.find((x) => x.balance_type === t)).find(Boolean) ?? b?.balances?.[0];
      if (pick && Number.isFinite(Number(pick.balance_amount.amount))) await tx.update(schema.bankAccount).set({ balance: Number(pick.balance_amount.amount).toFixed(2), balanceAt: new Date() }).where(eq(schema.bankAccount.id, acc.id));
    } catch (err) {
      if (!(err instanceof FeedError)) throw err;
      if (err.expired) status = "error";
      error = err.expired ? "The bank's approval has ended. Connect again to continue." : err.status === 429 ? "The bank's daily limit was reached. Trackr tries again later." : err.message;
      break;
    }
  }
  const now = new Date().toISOString();
  await tx.update(schema.connection).set({ status, config: { ...cfg, lastTryAt: now, lastSyncAt: error ? cfg.lastSyncAt : now, lastError: error } }).where(eq(schema.connection.id, connectionId));
  return { added, confirmed: added ? await autoConfirm(tx, orgId) : 0, error };
}

let running = false;

/** Every connection not tried in the last six hours. Called hourly by the web server and nightly. */
export async function syncAllFeeds(db: Db): Promise<{ synced: number; added: number; errors: string[] }> {
  const env = feedEnv();
  const out = { synced: 0, added: 0, errors: [] as string[] };
  if (running || !env.configured) return out;
  running = true;
  try {
    for (const o of (await db.execute<{ id: string }>(sql`select app.list_org_ids() as id`)).rows) {
      const feeds = await withOrg(db, { orgId: o.id }, (tx) => listFeeds(tx));
      for (const f of feeds) {
        if (f.status !== "active" || (f.lastTryAt && Date.now() - Date.parse(f.lastTryAt) < 5.9 * 3_600_000)) continue;
        try {
          const r = await withOrg(db, { orgId: o.id }, (tx) => syncFeed(tx, o.id, f.id));
          out.synced += 1;
          out.added += r.added;
          if (r.error) out.errors.push(`${f.bank}: ${r.error}`);
        } catch (err) {
          out.errors.push(`${f.bank}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    return out;
  } finally {
    running = false;
  }
}
