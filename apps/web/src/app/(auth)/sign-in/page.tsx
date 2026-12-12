"use client";

import { useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";

export default function SignInPage() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The page speaks the browser's language: Romanian for Romanian browsers, English otherwise.
  const [lang, setLang] = useState<"en" | "ro">("en");
  useEffect(() => setLang(navigator.language.toLowerCase().startsWith("ro") ? "ro" : "en"), []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const res = await authClient.signIn.email({ email: String(f.get("email")), password: String(f.get("password")) });
    if (res.error) {
      setBusy(false);
      setError(res.error.message ?? "Sign-in failed");
      return;
    }
    // With two-factor on, the client plugin redirects to /two-factor instead.
    if (!(res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) window.location.href = "/";
  }

  const ro = lang === "ro";
  return (
    <div className="center">
      <div className="authbox">
        <div className="brand" style={{ color: "var(--ink)", paddingLeft: 0, paddingBottom: 14 }}>
          <i aria-hidden /> Trackr
        </div>
        <form className="card" onSubmit={onSubmit}>
          <h1>{ro ? "Autentificare" : "Sign in"}</h1>
          {error && <div className="notice err" role="alert">{error}</div>}
          <label className="field">
            <span>Email</span>
            <input type="email" name="email" autoComplete="username" required autoFocus />
          </label>
          <label className="field">
            <span>{ro ? "Parolă" : "Password"}</span>
            <input type="password" name="password" autoComplete="current-password" required />
          </label>
          <button className="btn primary" type="submit" disabled={busy} style={{ width: "100%", justifyContent: "center" }}>
            {busy ? "…" : ro ? "Intră în cont" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
