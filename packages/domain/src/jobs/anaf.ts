import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { schema, type Tx } from "@trackr/db";
import { and, eq, isNull } from "drizzle-orm";
import {
  type CompanyFacts, parseCompany, parseMessageList, parseStatusResponse, parseUploadResponse, parseValidation,
  type AnafMessage, type StatusResult, type UploadResult,
} from "../efactura";

/**
 * ANAF's web services, as Nerva uses them.
 *
 * Public, no account needed (webservicesp.anaf.ro): the taxpayer register (PlatitorTvaRest v9),
 * the XML validator and the XML-to-PDF rendering. These work before any SPV connection.
 *
 * Through SPV with OAuth 2.0 (api.anaf.ro): upload, status, message list and download. ANAF's
 * OAuth is the authorization-code flow: the certificate holder signs in at logincert.anaf.ro
 * with a qualified certificate and ANAF returns tokens for that person (access 90 days,
 * refresh 365 days). One OAuth application, registered in SPV under "Editare profil Oauth",
 * serves every organization: tokens identify the person and their companies, not the app.
 *
 * Hosts can be pointed elsewhere (ANAF_LOGIN_URL, ANAF_API_URL, ANAF_PUBLIC_URL) for tests.
 */
export interface AnafEnv {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  loginUrl: string;
  apiUrl: string;
  publicUrl: string;
  /** True when a client id and secret are set: SPV connection is possible. */
  configured: boolean;
}

export function anafEnv(env: Record<string, string | undefined> = process.env): AnafEnv {
  const app = (env.APP_URL || env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/$/, "");
  const clientId = env.ANAF_CLIENT_ID ?? "";
  const clientSecret = env.ANAF_CLIENT_SECRET ?? "";
  return {
    clientId,
    clientSecret,
    // ANAF refuses http return addresses. On one's own computer Nerva opens https on port 3443 just
    // for this step (apps/web/src/lib/local-https.ts).
    redirectUri: env.ANAF_REDIRECT_URI || `${/^http:\/\/localhost(:\d+)?$/.test(app) ? "https://localhost:3443" : app}/api/anaf/callback`,
    loginUrl: (env.ANAF_LOGIN_URL || "https://logincert.anaf.ro").replace(/\/$/, ""),
    apiUrl: (env.ANAF_API_URL || "https://api.anaf.ro").replace(/\/$/, ""),
    publicUrl: (env.ANAF_PUBLIC_URL || "https://webservicesp.anaf.ro").replace(/\/$/, ""),
    configured: !!clientId && !!clientSecret,
  };
}

// ---------------------------------------------------------------- secrets

function tokenKey(env: Record<string, string | undefined> = process.env): Buffer {
  const raw = env.ANAF_TOKEN_KEY;
  if (raw) {
    const k = Buffer.from(raw, raw.length === 64 ? "hex" : "base64");
    if (k.length !== 32) throw new Error("ANAF_TOKEN_KEY must be 32 bytes, as 64 hex characters or base64");
    return k;
  }
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 16) throw new Error("Set BETTER_AUTH_SECRET (or ANAF_TOKEN_KEY) before connecting to ANAF");
  return Buffer.from(hkdfSync("sha256", secret, "trackr", "anaf-oauth-tokens", 32));
}

/** AES-256-GCM: "v1.<iv>.<tag>.<ciphertext>", base64url. */
export function sealSecret(plain: string, env?: Record<string, string | undefined>): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", tokenKey(env), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function openSecret(sealed: string, env?: Record<string, string | undefined>): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !body) throw new Error("Unknown secret format");
  const d = createDecipheriv("aes-256-gcm", tokenKey(env), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

// ---------------------------------------------------------------- settings and connection

export const EFACTURA_SETTING_KEY = "efactura";
export const ANAF_CONNECTOR = "anaf";

export interface EfacturaSettings {
  /** ANAF's test environment accepts invoices without legal effect; production is the real thing. */
  environment: "test" | "prod";
  /** Send an invoice to ANAF as soon as it is issued. */
  sendOnIssue: boolean;
  /** Fetch received invoices and statuses every night and hour. */
  autoSync: boolean;
}
export const DEFAULT_EFACTURA_SETTINGS: EfacturaSettings = { environment: "test", sendOnIssue: false, autoSync: true };

export async function readEfacturaSettings(tx: Tx): Promise<EfacturaSettings> {
  const [row] = await tx.select().from(schema.orgSetting).where(eq(schema.orgSetting.key, EFACTURA_SETTING_KEY));
  const v = (row?.value ?? {}) as Partial<EfacturaSettings>;
  return {
    environment: v.environment === "prod" ? "prod" : "test",
    sendOnIssue: v.sendOnIssue === true,
    autoSync: v.autoSync !== false,
  };
}

export interface Tokens { access: string; refresh: string; accessExpiresAt: string; refreshExpiresAt: string }
export interface ConnectionInfo {
  id: string;
  status: "active" | "paused" | "error";
  connectedAt: string | null;
  connectedBy: string | null;
  accessExpiresAt: string | null;
  refreshExpiresAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
}

const DAY = 86_400_000;

export async function loadConnection(tx: Tx): Promise<(ConnectionInfo & { tokens: Tokens | null }) | null> {
  const [c] = await tx.select().from(schema.connection).where(and(eq(schema.connection.connectorKey, ANAF_CONNECTOR), isNull(schema.connection.deletedAt)));
  if (!c) return null;
  const [sec] = await tx.select().from(schema.connectionSecret).where(and(eq(schema.connectionSecret.connectionId, c.id), isNull(schema.connectionSecret.deletedAt)));
  const cfg = (c.config ?? {}) as Record<string, string | null>;
  let tokens: Tokens | null = null;
  if (sec) {
    try {
      tokens = JSON.parse(openSecret(sec.ciphertext)) as Tokens;
    } catch {
      tokens = null;
    }
  }
  return {
    id: c.id, status: c.status, tokens,
    connectedAt: cfg.connectedAt ?? null, connectedBy: cfg.connectedBy ?? null,
    accessExpiresAt: tokens?.accessExpiresAt ?? null, refreshExpiresAt: tokens?.refreshExpiresAt ?? null,
    lastSyncAt: cfg.lastSyncAt ?? null, lastError: cfg.lastError ?? null,
  };
}

export async function saveTokens(tx: Tx, orgId: string, userId: string | null, tokens: Tokens, who?: string) {
  const existing = await loadConnection(tx);
  const sealed = sealSecret(JSON.stringify(tokens));
  let id = existing?.id;
  if (!id) {
    const [c] = await tx.insert(schema.connection).values({ orgId, connectorKey: ANAF_CONNECTOR, status: "active", credentialsRef: "connection_secret", config: { connectedAt: new Date().toISOString(), connectedBy: who ?? null }, createdBy: userId }).returning({ id: schema.connection.id });
    id = c!.id;
  } else {
    await updateConnection(tx, id, { status: "active", lastError: null, ...(who ? { connectedAt: new Date().toISOString(), connectedBy: who } : {}) });
  }
  const [sec] = await tx.select({ id: schema.connectionSecret.id }).from(schema.connectionSecret).where(eq(schema.connectionSecret.connectionId, id));
  if (sec) await tx.update(schema.connectionSecret).set({ ciphertext: sealed, deletedAt: null }).where(eq(schema.connectionSecret.id, sec.id));
  else await tx.insert(schema.connectionSecret).values({ orgId, connectionId: id, ciphertext: sealed });
}

export async function updateConnection(tx: Tx, id: string, patch: Partial<Record<"connectedAt" | "connectedBy" | "lastSyncAt" | "lastError", string | null>> & { status?: "active" | "paused" | "error" }) {
  const [c] = await tx.select().from(schema.connection).where(eq(schema.connection.id, id));
  if (!c) return;
  const { status, ...cfg } = patch;
  await tx.update(schema.connection).set({ ...(status ? { status } : {}), config: { ...((c.config ?? {}) as object), ...cfg } }).where(eq(schema.connection.id, id));
}

/** Forgets the tokens. ANAF itself keeps the OAuth application; "Renunțare Oauth" in SPV removes it there. */
export async function disconnect(tx: Tx) {
  const c = await loadConnection(tx);
  if (!c) return;
  const now = new Date();
  await tx.update(schema.connectionSecret).set({ deletedAt: now, ciphertext: "removed" }).where(eq(schema.connectionSecret.connectionId, c.id));
  await tx.update(schema.connection).set({ deletedAt: now, status: "paused" }).where(eq(schema.connection.id, c.id));
}

// ---------------------------------------------------------------- calls

export interface CallLog { tx: Tx; orgId: string }

async function logged<T>(log: CallLog | null, endpoint: string, cif: string | null, run: () => Promise<{ value: T; status: number; ok: boolean; message?: string | null; refId?: string | null }>): Promise<T> {
  const t0 = Date.now();
  try {
    const r = await run();
    if (log) await log.tx.insert(schema.anafLog).values({ orgId: log.orgId, endpoint, cif, httpStatus: r.status, ok: r.ok, ms: Date.now() - t0, message: r.message?.slice(0, 500) ?? null, refId: r.refId ?? null });
    return r.value;
  } catch (err) {
    if (log) await log.tx.insert(schema.anafLog).values({ orgId: log.orgId, endpoint, cif, httpStatus: null, ok: false, ms: Date.now() - t0, message: (err instanceof Error ? err.message : String(err)).slice(0, 500) });
    throw err;
  }
}

const timeout = (ms: number) => AbortSignal.timeout(ms);

export class AnafError extends Error {
  constructor(message: string, readonly status: number | null, readonly code: "auth" | "limit" | "http" | "network" = "http") {
    super(message);
  }
}

async function http(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: timeout(init.timeoutMs ?? 30_000) });
  } catch (err) {
    throw new AnafError(`ANAF could not be reached (${err instanceof Error ? err.message : String(err)})`, null, "network");
  }
  if (res.status === 401 || res.status === 403) throw new AnafError("ANAF refused the access token: connect again", res.status, "auth");
  if (res.status === 429) throw new AnafError("ANAF's request limit was reached: try again in a minute", res.status, "limit");
  return res;
}

/** The public register, max 100 CUIs a call and one call a second, as ANAF asks. */
export async function lookupCompanies(cuis: string[], date: string, log: CallLog | null = null, env = anafEnv()): Promise<{ found: CompanyFacts[]; notFound: string[] }> {
  const found: CompanyFacts[] = [];
  const notFound: string[] = [];
  const list = [...new Set(cuis.filter((c) => /^\d{2,10}$/.test(c)))];
  for (let i = 0; i < list.length; i += 100) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1100));
    const batch = list.slice(i, i + 100);
    const body = await logged(log, "register", batch.length === 1 ? batch[0]! : `${batch.length} CUIs`, async () => {
      const res = await http(`${env.publicUrl}/api/PlatitorTvaRest/v9/tva`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch.map((c) => ({ cui: Number(c), data: date }))) });
      const json = (await res.json().catch(() => ({}))) as { found?: unknown[]; notFound?: unknown[] };
      return { value: json, status: res.status, ok: res.ok || res.status === 404 };
    });
    for (const f of body.found ?? []) {
      const facts = parseCompany(f, date);
      if (facts) found.push(facts);
    }
    for (const n of body.notFound ?? []) notFound.push(String(typeof n === "object" && n ? (n as { cui?: unknown }).cui ?? "" : n));
  }
  return { found, notFound };
}

/** ANAF's own validation of an XML, before sending. Works without an SPV connection. */
export async function validateAtAnaf(xml: string, kind: "FACT1" | "FCN", log: CallLog | null = null, env = anafEnv()) {
  return logged(log, "validate", null, async () => {
    const res = await http(`${env.publicUrl}/prod/FCTEL/rest/validare/${kind}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: xml });
    const v = parseValidation(await res.json().catch(() => ({})));
    return { value: v, status: res.status, ok: res.ok, message: v.ok ? null : v.messages.join(" | ") };
  });
}

/** ANAF's PDF rendering of an XML invoice. Null when ANAF answers with anything but a PDF. */
export async function pdfAtAnaf(xml: string, kind: "FACT1" | "FCN", log: CallLog | null = null, env = anafEnv()): Promise<Buffer | null> {
  return logged(log, "pdf", null, async () => {
    const res = await http(`${env.publicUrl}/prod/FCTEL/rest/transformare/${kind}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: xml, timeoutMs: 60_000 });
    const buf = Buffer.from(await res.arrayBuffer());
    const pdf = buf.subarray(0, 4).toString() === "%PDF";
    return { value: pdf ? buf : null, status: res.status, ok: pdf };
  });
}

// ---------------------------------------------------------------- OAuth

export function authorizeUrl(state: string, env = anafEnv()) {
  const q = new URLSearchParams({ response_type: "code", client_id: env.clientId, redirect_uri: env.redirectUri, state, token_content_type: "jwt" });
  return `${env.loginUrl}/anaf-oauth2/v1/authorize?${q}`;
}

function jwtExpiry(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: number };
    return payload.exp ? new Date(payload.exp * 1000).toISOString() : null;
  } catch {
    return null;
  }
}

async function tokenCall(form: Record<string, string>, log: CallLog | null, env: AnafEnv): Promise<Tokens> {
  return logged(log, form.grant_type === "refresh_token" ? "oauth-refresh" : "oauth-token", null, async () => {
    const res = await http(`${env.loginUrl}/anaf-oauth2/v1/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${env.clientId}:${env.clientSecret}`).toString("base64")}` },
      body: new URLSearchParams({ ...form, token_content_type: "jwt" }),
    });
    const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !j.access_token) throw new AnafError(`ANAF did not issue a token: ${j.error_description ?? j.error ?? res.status}`, res.status, "auth");
    const now = Date.now();
    const refresh = j.refresh_token ?? form.refresh_token ?? "";
    return {
      value: {
        access: j.access_token,
        refresh,
        accessExpiresAt: jwtExpiry(j.access_token) ?? new Date(now + (j.expires_in ? j.expires_in * 1000 : 90 * DAY)).toISOString(),
        refreshExpiresAt: (refresh && jwtExpiry(refresh)) || new Date(now + 365 * DAY).toISOString(),
      },
      status: res.status,
      ok: true,
    };
  });
}

export const exchangeCode = (code: string, log: CallLog | null = null, env = anafEnv()) =>
  tokenCall({ grant_type: "authorization_code", code, redirect_uri: env.redirectUri, client_id: env.clientId, client_secret: env.clientSecret }, log, env);
export const refreshTokens = (refresh: string, log: CallLog | null = null, env = anafEnv()) =>
  tokenCall({ grant_type: "refresh_token", refresh_token: refresh, client_id: env.clientId, client_secret: env.clientSecret }, log, env);

/** A usable access token: refreshed when it expires within 10 days. Null when not connected. */
export async function accessToken(tx: Tx, orgId: string, env = anafEnv()): Promise<string | null> {
  const c = await loadConnection(tx);
  if (!c?.tokens || c.status === "paused") return null;
  const left = Date.parse(c.tokens.accessExpiresAt) - Date.now();
  if (left > 10 * DAY) return c.tokens.access;
  if (Date.parse(c.tokens.refreshExpiresAt) < Date.now()) {
    await updateConnection(tx, c.id, { status: "error", lastError: "The ANAF authorisation has expired: connect again with the certificate" });
    return null;
  }
  try {
    const t = await refreshTokens(c.tokens.refresh, { tx, orgId }, env);
    await saveTokens(tx, orgId, null, t);
    return t.access;
  } catch (err) {
    await updateConnection(tx, c.id, { status: "error", lastError: err instanceof Error ? err.message : String(err) });
    return left > 0 ? c.tokens.access : null;
  }
}

// ---------------------------------------------------------------- e-Factura

const base = (env: AnafEnv, environment: "test" | "prod") => `${env.apiUrl}/${environment}/FCTEL/rest`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function uploadInvoice(o: { token: string; environment: "test" | "prod"; xml: string; cif: string; b2c: boolean; creditNote: boolean }, log: CallLog | null, env = anafEnv()): Promise<UploadResult> {
  return logged(log, o.b2c ? "uploadb2c" : "upload", o.cif, async () => {
    const q = new URLSearchParams({ standard: o.creditNote ? "CN" : "UBL", cif: o.cif });
    const res = await http(`${base(env, o.environment)}/${o.b2c ? "uploadb2c" : "upload"}?${q}`, { method: "POST", headers: { ...bearer(o.token), "Content-Type": "text/plain" }, body: o.xml });
    const text = await res.text();
    const r = res.ok ? parseUploadResponse(text) : { ok: false, uploadId: null, errors: [`HTTP ${res.status}: ${text.slice(0, 300)}`] };
    return { value: r, status: res.status, ok: r.ok, message: r.errors.join(" | ") || null, refId: r.uploadId };
  });
}

export async function invoiceStatus(o: { token: string; environment: "test" | "prod"; uploadId: string }, log: CallLog | null, env = anafEnv()): Promise<StatusResult> {
  return logged(log, "status", null, async () => {
    const res = await http(`${base(env, o.environment)}/stareMesaj?id_incarcare=${encodeURIComponent(o.uploadId)}`, { headers: bearer(o.token) });
    const r = parseStatusResponse(await res.text());
    return { value: r, status: res.status, ok: res.ok && r.state !== "error", message: r.errors.join(" | ") || r.state, refId: o.uploadId };
  });
}

export async function listMessages(o: { token: string; environment: "test" | "prod"; cif: string; days: number; filter?: "E" | "T" | "P" | "R" }, log: CallLog | null, env = anafEnv()): Promise<AnafMessage[]> {
  return logged(log, "messages", o.cif, async () => {
    const q = new URLSearchParams({ zile: String(Math.max(1, Math.min(60, o.days))), cif: o.cif, ...(o.filter ? { filtru: o.filter } : {}) });
    const res = await http(`${base(env, o.environment)}/listaMesajeFactura?${q}`, { headers: bearer(o.token) });
    const r = parseMessageList(await res.json().catch(() => ({})));
    if (r.error) throw new AnafError(r.error, res.status);
    return { value: r.messages, status: res.status, ok: true, message: `${r.messages.length} messages` };
  });
}

export async function downloadMessage(o: { token: string; environment: "test" | "prod"; id: string }, log: CallLog | null, env = anafEnv()): Promise<Buffer> {
  return logged(log, "download", null, async () => {
    const res = await http(`${base(env, o.environment)}/descarcare?id=${encodeURIComponent(o.id)}`, { headers: bearer(o.token), timeoutMs: 60_000 });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.subarray(0, 2).toString() !== "PK") {
      const msg = (() => { try { return (JSON.parse(buf.toString("utf8")) as { eroare?: string }).eroare; } catch { return null; } })();
      throw new AnafError(msg ?? `ANAF did not return a file (HTTP ${res.status})`, res.status);
    }
    return { value: buf, status: res.status, ok: true, refId: o.id };
  });
}
