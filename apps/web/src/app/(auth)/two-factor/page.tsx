"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export default function TwoFactorPage() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const code = String(f.get("code")).trim();
    setBusy(true);
    setError(null);
    const res = backup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code, trustDevice: f.get("trust") === "on" });
    if (res.error) {
      setBusy(false);
      setError(res.error.message ?? "The code is not valid");
      return;
    }
    window.location.href = "/";
  }

  return (
    <div className="center">
      <div className="authbox">
        <form className="card" onSubmit={onSubmit}>
          <h1>Two-factor · Doi pași</h1>
          <p className="muted">
            {backup ? "Enter one of your backup codes. · Introdu un cod de rezervă." : "Enter the 6-digit code from your authenticator app. · Introdu codul din aplicația de autentificare."}
          </p>
          {error && <div className="notice err" role="alert">{error}</div>}
          <label className="field">
            <span>{backup ? "Backup code" : "Code"}</span>
            <input type="text" name="code" inputMode={backup ? "text" : "numeric"} autoComplete="one-time-code" required autoFocus />
          </label>
          {!backup && (
            <label style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 12 }}>
              <input type="checkbox" name="trust" /> Trust this device for 30 days
            </label>
          )}
          <button className="btn primary" type="submit" disabled={busy} style={{ width: "100%", justifyContent: "center" }}>
            Verify
          </button>
          <p style={{ marginBottom: 0 }}>
            <button type="button" className="btn sm" onClick={() => setBackup(!backup)}>
              {backup ? "Use the authenticator app" : "Use a backup code"}
            </button>
          </p>
        </form>
      </div>
    </div>
  );
}
