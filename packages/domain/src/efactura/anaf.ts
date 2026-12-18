import { countyCode, cuiDigits, sectorFromPostal } from "./ro";
import { parseXml } from "./xml";

/**
 * Reading ANAF's answers. The shapes follow ANAF's published web-service documentation for
 * RO e-Factura (upload, stareMesaj, listaMesajeFactura, descarcare, validare) and the public
 * taxpayer register (PlatitorTvaRest v9). Every parser is defensive: a field ANAF leaves out
 * becomes null, never an exception.
 */

export interface UploadResult { ok: boolean; uploadId: string | null; errors: string[] }

/** `<header ExecutionStatus="0" index_incarcare="…"/>` or `<header ExecutionStatus="1"><Errors errorMessage="…"/></header>`. */
export function parseUploadResponse(xml: string): UploadResult {
  const doc = parseXml(xml);
  const errors = collectErrors(doc);
  const status = doc.attrs.ExecutionStatus;
  const uploadId = doc.attrs.index_incarcare ?? null;
  return { ok: status === "0" && !!uploadId, uploadId, errors };
}

export type AnafState = "ok" | "nok" | "processing" | "rejected" | "error";
export interface StatusResult { state: AnafState; downloadId: string | null; errors: string[] }

/** stareMesaj: ok and nok carry `id_descarcare`; "in prelucrare" means keep waiting. */
export function parseStatusResponse(xml: string): StatusResult {
  const doc = parseXml(xml);
  const errors = collectErrors(doc);
  const stare = (doc.attrs.stare ?? "").toLowerCase();
  const state: AnafState =
    stare === "ok" ? "ok" : stare === "nok" ? "nok" : stare.startsWith("in prelucrare") ? "processing" : stare.startsWith("xml cu erori") ? "rejected" : "error";
  return { state, downloadId: doc.attrs.id_descarcare ?? null, errors };
}

function collectErrors(n: ReturnType<typeof parseXml>): string[] {
  const out: string[] = [];
  const walk = (x: ReturnType<typeof parseXml>) => {
    if (x.name === "Errors" && x.attrs.errorMessage) out.push(x.attrs.errorMessage);
    x.children.forEach(walk);
  };
  walk(n);
  return out;
}

export type MessageKind = "received" | "sent" | "errors" | "buyer_message" | "other";
export interface AnafMessage {
  id: string;
  uploadId: string | null;
  cif: string | null;
  kind: MessageKind;
  createdAt: string | null;
  details: string | null;
  /** The issuer's CIF for a received invoice, from `detalii` ("… cif_emitent=123 …"). */
  issuerCif: string | null;
  buyerCif: string | null;
}

const KIND: Record<string, MessageKind> = { "FACTURA PRIMITA": "received", "FACTURA TRIMISA": "sent", "ERORI FACTURA": "errors" };

/** "202612151030" -> "2026-12-15T10:30:00". ANAF writes `data_creare` as yyyyMMddHHmm. */
export function anafTimestamp(v: unknown): string | null {
  const s = String(v ?? "");
  const m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00` : null;
}

/** listaMesajeFactura / listaMesajePaginatieFactura JSON. "No messages" is an empty list, not an error. */
export function parseMessageList(json: unknown): { messages: AnafMessage[]; error: string | null; pages: number | null } {
  const o = (json ?? {}) as Record<string, unknown>;
  const eroare = typeof o.eroare === "string" ? o.eroare : null;
  const none = !!eroare && /nu exista mesaje/i.test(eroare);
  const list = Array.isArray(o.mesaje) ? (o.mesaje as Record<string, unknown>[]) : [];
  const messages = list.map((m): AnafMessage => {
    const details = typeof m.detalii === "string" ? m.detalii : null;
    const tip = String(m.tip ?? "").toUpperCase().trim();
    return {
      id: String(m.id ?? ""),
      uploadId: m.id_solicitare != null ? String(m.id_solicitare) : null,
      cif: m.cif != null ? String(m.cif) : null,
      kind: KIND[tip] ?? (tip.startsWith("MESAJ CUMPARATOR") ? "buyer_message" : "other"),
      createdAt: anafTimestamp(m.data_creare),
      details,
      issuerCif: details?.match(/cif_emitent=(\d+)/)?.[1] ?? null,
      buyerCif: details?.match(/cif_beneficiar=(\d+)/)?.[1] ?? null,
    };
  });
  const pages = typeof o.numar_total_pagini === "number" ? o.numar_total_pagini : null;
  return { messages: messages.filter((m) => m.id), error: none ? null : eroare, pages };
}

/** The public validator: `{ stare: "ok" | "nok", Messages: [{ message }] }`. */
export function parseValidation(json: unknown): { ok: boolean; messages: string[] } {
  const o = (json ?? {}) as Record<string, unknown>;
  const msgs = Array.isArray(o.Messages) ? (o.Messages as { message?: unknown }[]).map((m) => String(m.message ?? "")).filter(Boolean) : [];
  return { ok: String(o.stare ?? "").toLowerCase() === "ok", messages: msgs };
}

/** What the public register says about a company on a date. */
export interface CompanyFacts {
  cui: string;
  name: string;
  address: string | null;
  street: string | null;
  city: string | null;
  county: string | null;
  postal: string | null;
  regCom: string | null;
  caen: string | null;
  phone: string | null;
  status: string | null;
  vatPayer: boolean;
  vatOnCollection: boolean;
  splitVat: boolean;
  inactive: boolean;
  /** Struck off (radiată) on a date. */
  deregisteredOn: string | null;
  eFactura: boolean;
  checkedOn: string;
}

const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** One `found[]` item of PlatitorTvaRest v9 into plain facts. */
export function parseCompany(item: unknown, checkedOn: string): CompanyFacts | null {
  const o = (item ?? {}) as Record<string, Record<string, unknown>>;
  const g = o.date_generale ?? {};
  const cui = cuiDigits(String(g.cui ?? ""));
  if (!cui) return null;
  const a = o.adresa_sediu_social ?? {};
  const street = [s(a.sdenumire_Strada), s(a.snumar_Strada) ? `nr. ${s(a.snumar_Strada)}` : null, s(a.sdetalii_Adresa)].filter(Boolean).join(", ") || null;
  const judet = s(a.scod_JudetAuto) ? `RO-${s(a.scod_JudetAuto)}` : countyCode(s(a.sdenumire_Judet));
  const locality = s(a.sdenumire_Localitate);
  const postal = s(a.scod_Postal) ?? s(g.codPostal);
  const inactive = o.stare_inactiv ?? {};
  return {
    cui,
    name: s(g.denumire) ?? "",
    address: s(g.adresa),
    street,
    city: judet === "RO-B" ? (locality?.match(/sector\s*([1-6])/i) ? `SECTOR${locality.match(/sector\s*([1-6])/i)![1]}` : sectorFromPostal(postal) ?? locality) : locality,
    county: judet,
    postal,
    regCom: s(g.nrRegCom),
    caen: s(g.cod_CAEN),
    phone: s(g.telefon),
    status: s(g.stare_inregistrare),
    vatPayer: o.inregistrare_scop_Tva?.scpTVA === true,
    vatOnCollection: o.inregistrare_RTVAI?.statusTvaIncasare === true,
    splitVat: o.inregistrare_SplitTVA?.statusSplitTVA === true,
    inactive: inactive.statusInactivi === true,
    deregisteredOn: s(inactive.dataRadiere),
    eFactura: g.statusRO_e_Factura === true,
    checkedOn,
  };
}

/** Warnings an owner should see about a tenant or supplier, from its register facts. */
export function companyWarnings(f: CompanyFacts): { level: "bad" | "warn"; en: string; ro: string }[] {
  const out: { level: "bad" | "warn"; en: string; ro: string }[] = [];
  if (f.deregisteredOn) out.push({ level: "bad", en: `Struck off the register on ${f.deregisteredOn}`, ro: `Radiată din registru la ${f.deregisteredOn}` });
  if (f.inactive) out.push({ level: "bad", en: "Declared inactive by ANAF: its invoices cannot be deducted", ro: "Declarată inactivă de ANAF: facturile ei nu pot fi deduse" });
  if (f.status && /dizolv|lichid|insolv|faliment|reorganiz/i.test(f.status)) out.push({ level: "bad", en: `Register status: ${f.status}`, ro: `Stare în registru: ${f.status}` });
  if (f.splitVat) out.push({ level: "warn", en: "Pays VAT through split VAT (plata defalcată)", ro: "Aplică plata defalcată a TVA" });
  return out;
}
