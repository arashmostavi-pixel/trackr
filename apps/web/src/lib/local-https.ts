import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer, type Server } from "node:https";

/**
 * ANAF accepts only https return addresses, while Nerva on someone's own computer runs on plain
 * http. For that case alone, this opens a small https door on the same machine. It serves nothing:
 * it passes the browser, with ANAF's one-time code, to the same path on Nerva's own address.
 * The certificate is made at start, lives in memory and is valid for localhost only, so the
 * browser warns once that it does not know it.
 */

const len = (n: number) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const oid = (hex: string) => tlv(0x06, Buffer.from(hex, "hex"));
const time = (d: Date) => tlv(0x18, Buffer.from(d.toISOString().replace(/[-:T]/g, "").slice(0, 14) + "Z"));

/** A self-signed X.509 certificate for localhost (ECDSA P-256, SHA-256). */
export function localCertificate(now = new Date()): { key: string; cert: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const algorithm = seq(oid("2a8648ce3d040302"));
  const name = seq(tlv(0x31, seq(oid("550403"), tlv(0x0c, Buffer.from("localhost")))));
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x01;
  const until = new Date(now.getTime() + 397 * 86_400_000);
  // Names it is valid for: localhost and 127.0.0.1.
  const names = seq(tlv(0x82, Buffer.from("localhost")), tlv(0x87, Buffer.from([127, 0, 0, 1])));
  const body = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))), tlv(0x02, serial), algorithm, name,
    seq(time(new Date(now.getTime() - 86_400_000)), time(until)), name,
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, seq(seq(oid("551d11"), tlv(0x04, names)))),
  );
  const der = seq(body, algorithm, tlv(0x03, Buffer.from([0]), sign("sha256", body, privateKey)));
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").trimEnd()}\n-----END CERTIFICATE-----\n`,
  };
}

/** The port to open for this return address, or null when Nerva does not need the extra door. */
export function localDoorPort(redirectUri: string, app: string): number | null {
  const to = new URL(redirectUri);
  const at = new URL(app);
  if (to.protocol !== "https:" || to.hostname !== "localhost" || at.protocol !== "http:") return null;
  const port = Number(to.port || 443);
  return port === Number(at.port || 80) ? null : port;
}

export function openLocalDoor(port: number, path: string, app: string): Server {
  const server = createServer(localCertificate(), (req, res) => {
    const url = new URL(req.url ?? "/", "https://localhost");
    if (req.method !== "GET" || url.pathname !== path) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(302, { Location: new URL(`${path}${url.search}`, app).toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
  });
  // Nerva works without it: Setup also takes the address pasted by hand.
  server.on("error", (err) => console.error(`local https on port ${port}: ${err.message}`));
  server.listen(port);
  server.unref();
  return server;
}
