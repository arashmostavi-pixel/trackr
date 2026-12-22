/**
 * A local stand-in for Enable Banking, for the end-to-end test and for trying the live bank feed
 * without an account. Same paths and shapes as api.enablebanking.com, fictional data. It checks
 * the signature of every call against the application's key.
 */
import { createPublicKey, randomUUID, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

export interface FakeTx { ref: string; on: string; amount: number; currency: string; name: string | null; iban: string | null; text: string }
export interface FakeBank { txs: FakeTx[]; iban: string; calls: { path: string; psu: boolean }[]; expired: boolean; close: () => void }

export function startFakeBank(port: number, keyFile: string): FakeBank {
  const key = createPublicKey(readFileSync(keyFile));
  const state: FakeBank = { txs: [], iban: "RO66BTRL0000000000000001", calls: [], expired: false, close: () => server.close() };
  let until = "";
  const party = (t: FakeTx) => ({ who: t.name ? { name: t.name } : null, account: t.iban ? { iban: t.iban } : null });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const send = (status: number, body: object) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      // The bank's own approval page: it approves and returns at once.
      if (url.pathname === "/approve") {
        const to = new URL(url.searchParams.get("to")!);
        to.searchParams.set("state", url.searchParams.get("state")!);
        to.searchParams.set("code", "one-time-code");
        res.writeHead(302, { location: to.toString() });
        return res.end();
      }
      const [h, b, s] = (req.headers.authorization ?? "").replace("Bearer ", "").split(".");
      if (!h || !b || !s || !verify("RSA-SHA256", Buffer.from(`${h}.${b}`), key, Buffer.from(s, "base64url"))) return send(401, { message: "Invalid token", code: 401 });
      state.calls.push({ path: `${req.method} ${url.pathname}`, psu: !!req.headers["psu-ip-address"] });
      if (url.pathname === "/aspsps") return send(200, { aspsps: ["Banca Transilvania", "BCR"].map((name) => ({ name, country: "RO", psu_types: ["business", "personal"], maximum_consent_validity: 15_552_000 })) });
      if (url.pathname === "/auth") {
        const body = JSON.parse(raw) as { state: string; redirect_url: string; access: { valid_until: string } };
        until = body.access.valid_until;
        return send(200, { url: `http://localhost:${port}/approve?${new URLSearchParams({ to: body.redirect_url, state: body.state })}`, authorization_id: randomUUID() });
      }
      if (url.pathname === "/sessions" && req.method === "POST")
        return JSON.parse(raw).code === "one-time-code"
          ? send(200, { session_id: randomUUID(), aspsp: { name: "Banca Transilvania", country: "RO" }, psu_type: "business", access: { valid_until: until }, accounts: [{ uid: "acc-1", name: "Cont curent chirii", currency: "RON", account_id: { iban: state.iban } }] })
          : send(422, { message: "Wrong authorization code", code: 422 });
      if (url.pathname.startsWith("/sessions/")) return send(200, { message: "OK" });
      if (state.expired) return send(401, { message: "Session is expired", code: 401, error: "EXPIRED_SESSION" });
      if (url.pathname.endsWith("/balances")) return send(200, { balances: [{ name: "Available", balance_type: "CLAV", balance_amount: { amount: "184250.75", currency: "RON" } }] });
      if (url.pathname.endsWith("/transactions")) {
        // Two lines a page, to exercise paging.
        const at = Number(url.searchParams.get("continuation_key") ?? 0);
        const from = url.searchParams.get("date_from") ?? "";
        const rows = state.txs.filter((t) => t.on >= from);
        return send(200, {
          continuation_key: at + 2 < rows.length ? String(at + 2) : null,
          transactions: rows.slice(at, at + 2).map((t) => ({
            entry_reference: t.ref, status: "BOOK", credit_debit_indicator: t.amount > 0 ? "CRDT" : "DBIT", booking_date: t.on, transaction_amount: { amount: Math.abs(t.amount).toFixed(2), currency: t.currency },
            ...(t.amount > 0 ? { debtor: party(t).who, debtor_account: party(t).account } : { creditor: party(t).who, creditor_account: party(t).account }), remittance_information: [t.text],
          })),
        });
      }
      send(404, { message: "Not found", code: 404 });
    });
  });
  server.listen(port);
  return state;
}
