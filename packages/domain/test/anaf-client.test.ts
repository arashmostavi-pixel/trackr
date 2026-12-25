/** The ANAF client's local parts: token encryption, the authorize address, settings. */
import { describe, expect, it } from "vitest";
import { anafEnv, authorizeUrl, openSecret, sealSecret } from "../src/jobs/anaf";

const env = { BETTER_AUTH_SECRET: "a-long-enough-secret-for-tests-0123456789" };

describe("token encryption", () => {
  it("seals with AES-256-GCM and opens again; a changed byte is refused", () => {
    const sealed = sealSecret('{"access":"eyJ.secret"}', env);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("secret");
    expect(openSecret(sealed, env)).toBe('{"access":"eyJ.secret"}');
    const [v, iv, tag, body] = sealed.split(".");
    const flipped = `${v}.${iv}.${tag}.${body!.slice(0, -2)}${body!.slice(-2) === "AA" ? "AB" : "AA"}`;
    expect(() => openSecret(flipped, env)).toThrow();
    expect(() => openSecret(sealed, { BETTER_AUTH_SECRET: "another-secret-another-secret-123" })).toThrow();
  });
  it("two seals of the same text differ (random IV)", () => {
    expect(sealSecret("x", env)).not.toBe(sealSecret("x", env));
  });
});

describe("settings", () => {
  it("defaults to ANAF's real hosts and the app's callback; empty values count as unset", () => {
    const e = anafEnv({ BETTER_AUTH_URL: "https://trackr.example.ro/", ANAF_REDIRECT_URI: "", ANAF_API_URL: "" });
    expect(e).toMatchObject({ configured: false, redirectUri: "https://trackr.example.ro/api/anaf/callback", apiUrl: "https://api.anaf.ro", loginUrl: "https://logincert.anaf.ro", publicUrl: "https://webservicesp.anaf.ro" });
  });
  it("builds the authorize address ANAF expects", () => {
    const e = anafEnv({ ANAF_CLIENT_ID: "cid", ANAF_CLIENT_SECRET: "s", BETTER_AUTH_URL: "http://localhost:3000" });
    const u = new URL(authorizeUrl("st4te", e));
    expect(`${u.origin}${u.pathname}`).toBe("https://logincert.anaf.ro/anaf-oauth2/v1/authorize");
    expect(Object.fromEntries(u.searchParams)).toEqual({ response_type: "code", client_id: "cid", redirect_uri: "https://localhost:3443/api/anaf/callback", state: "st4te", token_content_type: "jwt" });
  });
});
