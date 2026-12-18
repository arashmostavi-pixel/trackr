/**
 * A local stand-in for ANAF's services, for the end-to-end test and for trying the e-Factura
 * screens without a certificate. It answers the same paths and shapes as logincert.anaf.ro,
 * api.anaf.ro and webservicesp.anaf.ro, from fictional data.
 *
 *   tsx e2e/fake-anaf.ts            # listens on 3998
 *   ANAF_LOGIN_URL=http://localhost:3998 ANAF_API_URL=http://localhost:3998 ANAF_PUBLIC_URL=http://localhost:3998 \
 *   ANAF_CLIENT_ID=demo ANAF_CLIENT_SECRET=demo pnpm start
 */
import { createServer, type Server } from "node:http";
import { buildUbl, type EInvoice, parseUbl, zip } from "@trackr/domain/efactura";

export interface FakeAnaf { server: Server; uploads: { cif: string; b2c: boolean; number: string | null; env: string }[]; close: () => void }

const jwt = (days: number) => {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "none" })}.${b({ exp: Math.floor(Date.now() / 1000) + days * 86_400, sub: "fake" })}.sig`;
};

/** A fictional supplier invoice for the buyer `cif`, with a delivery address on "Calea Floreasca". */
function supplierInvoice(cif: string, n: number): string {
  const inv: EInvoice = {
    typeCode: 380, number: `ENR${1000 + n}`, issueDate: new Date().toISOString().slice(0, 10), dueDate: null, currency: "RON",
    seller: { name: "Energie Exemplu SA", cui: "12345674", vatRegistered: true, address: { street: "Str. Furnizorului 1", city: "Cluj-Napoca", county: "RO-CJ" } },
    buyer: { name: "Cumpărător", cui: cif, vatRegistered: true, address: { street: "Str. Exemplului nr. 10", city: "Sector 1", county: "RO-B" } },
    lines: [{ description: "Energie electrică, loc de consum Calea Floreasca 169A", quantity: 1, unitCode: "C62", net: 1250, vatCategory: "S", vatPct: 21 }],
    notes: ["Loc de consum: Calea Floreasca 169A, Sector 1"],
  };
  return buildUbl(inv);
}

export function startFakeAnaf(port = 3998): FakeAnaf {
  const uploads: FakeAnaf["uploads"] = [];
  const statusOf = new Map<string, "ok" | "nok">();
  const xmlOf = new Map<string, string>();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const p = url.pathname;
      const send = (status: number, body: string | Buffer, type = "application/json") => {
        res.writeHead(status, { "content-type": type });
        res.end(body);
      };
      // OAuth: authorize sends the browser straight back with a code; token issues JWTs.
      if (p === "/anaf-oauth2/v1/authorize") {
        const back = new URL(url.searchParams.get("redirect_uri")!);
        back.searchParams.set("code", "fake-code");
        back.searchParams.set("state", url.searchParams.get("state") ?? "");
        res.writeHead(302, { location: back.toString() });
        return res.end();
      }
      if (p === "/anaf-oauth2/v1/token") {
        if (!/^Basic /.test(req.headers.authorization ?? "")) return send(401, JSON.stringify({ error: "invalid_client" }));
        return send(200, JSON.stringify({ access_token: jwt(90), refresh_token: jwt(365), expires_in: 7_776_000, token_type: "Bearer" }));
      }
      // Public register: every valid-looking CUI is a fictional company in Bucharest, Sector 2.
      if (p === "/api/PlatitorTvaRest/v9/tva") {
        const asked = JSON.parse(raw || "[]") as { cui: number; data: string }[];
        return send(200, JSON.stringify({
          found: asked.map((a, i) => ({
            date_generale: { cui: a.cui, data: a.data, denumire: `FIRMA EXEMPLU ${a.cui} SRL`, adresa: `MUNICIPIUL BUCUREŞTI, SECTOR 2, STR. EXEMPLU, NR.${i + 1}`, nrRegCom: `J40/${a.cui % 10_000}/2015`, cod_CAEN: "6820", stare_inregistrare: "INREGISTRAT din data 01.03.2015", statusRO_e_Factura: true },
            inregistrare_scop_Tva: { scpTVA: true, perioade_TVA: [] },
            inregistrare_RTVAI: { statusTvaIncasare: false },
            stare_inactiv: { statusInactivi: String(a.cui).endsWith("9"), dataRadiere: "" },
            inregistrare_SplitTVA: { statusSplitTVA: false },
            adresa_sediu_social: { sdenumire_Strada: "Str. Exemplu", snumar_Strada: String(i + 1), sdenumire_Localitate: "Sector 2 Mun. Bucureşti", scod_JudetAuto: "B", scod_Postal: "021234" },
          })),
          notFound: [],
        }));
      }
      if (/^\/prod\/FCTEL\/rest\/validare\/(FACT1|FCN)$/.test(p)) {
        const ok = raw.includes("CIUS-RO:1.0.1") && raw.includes("<cbc:CountrySubentity>");
        return send(200, JSON.stringify(ok ? { stare: "ok", trace_id: "t" } : { stare: "nok", Messages: [{ message: "E: validari globale eroare: [BR-RO-110]" }], trace_id: "t" }));
      }
      if (/^\/prod\/FCTEL\/rest\/transformare\/(FACT1|FCN)/.test(p)) return send(200, Buffer.from("%PDF-1.4\n% fake\n"), "application/pdf");
      const m = p.match(/^\/(test|prod)\/FCTEL\/rest\/(\w+)$/);
      if (m) {
        if (!/^Bearer /.test(req.headers.authorization ?? "")) return send(403, "Forbidden", "text/plain");
        const [, env, op] = m;
        if (op === "upload" || op === "uploadb2c") {
          const id = String(5_000_000 + uploads.length + 1);
          let number: string | null = null;
          try { number = parseUbl(raw).number; } catch { number = null; }
          uploads.push({ cif: url.searchParams.get("cif") ?? "", b2c: op === "uploadb2c", number, env: env! });
          // An invoice whose buyer has no county is refused, so the rejected path is tested too.
          statusOf.set(id, /<cac:AccountingCustomerParty>[\s\S]*<cbc:CountrySubentity><\/cbc:CountrySubentity>/.test(raw) ? "nok" : "ok");
          xmlOf.set(id, raw);
          return send(200, `<?xml version="1.0" encoding="UTF-8"?><header xmlns="mfp:anaf:dgti:spv:respUploadFisier:v1" dateResponse="202612181200" ExecutionStatus="0" index_incarcare="${id}"/>`, "application/xml");
        }
        if (op === "stareMesaj") {
          const id = url.searchParams.get("id_incarcare") ?? "";
          const st = statusOf.get(id);
          return send(200, st ? `<header xmlns="mfp:anaf:dgti:efactura:stareMesajFactura:v1" stare="${st}" id_descarcare="D${id}"/>` : `<header><Errors errorMessage="Nu exista factura cu id_incarcare= ${id}"/></header>`, "application/xml");
        }
        if (op === "listaMesajeFactura") {
          const cif = url.searchParams.get("cif") ?? "";
          if (url.searchParams.get("filtru") && url.searchParams.get("filtru") !== "P") return send(200, JSON.stringify({ eroare: "Nu exista mesaje in ultimele 60 zile" }));
          return send(200, JSON.stringify({
            mesaje: [{ data_creare: "202612181030", cif, id_solicitare: "4001", detalii: `Factura cu id_incarcare=4001 emisa de cif_emitent=12345674 pentru cif_beneficiar=${cif}`, tip: "FACTURA PRIMITA", id: `R${cif}` }],
            serial: "1", cui: cif, titlu: "Lista Mesaje disponibile",
          }));
        }
        if (op === "descarcare") {
          const id = url.searchParams.get("id") ?? "";
          const up = id.startsWith("D") ? id.slice(1) : "";
          const xml = id.startsWith("R")
            ? supplierInvoice(id.slice(1), Number(id.slice(-3)) || 1)
            : statusOf.get(up) === "ok"
              ? xmlOf.get(up) ?? ""
              : `<?xml version="1.0"?><header><Error errorMessage="E: [BR-RO-110] Codul subdiviziunii nu respecta lista ISO 3166-2:RO"/></header>`;
          return send(200, zip([{ name: `${id}.xml`, data: xml }, { name: `semnatura_${id}.xml`, data: "<Signature/>" }]), "application/zip");
        }
      }
      send(404, JSON.stringify({ error: "not found", path: p }));
    });
  });
  server.listen(port);
  return { server, uploads, close: () => server.close() };
}

if (process.argv[1]?.endsWith("fake-anaf.ts")) {
  startFakeAnaf(Number(process.env.PORT ?? 3998));
  console.log(`fake ANAF on http://localhost:${process.env.PORT ?? 3998}`);
}
