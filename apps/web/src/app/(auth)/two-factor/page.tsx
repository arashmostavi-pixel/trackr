"use client";

import { useState } from "react";
import { useAuthStage } from "@/components/auth-stage";
import { authClient } from "@/lib/auth-client";

export default function TwoFactorPage() {
  const { lang, leave } = useAuthStage();
  const ro = lang === "ro";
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
      setError(ro ? "Codul nu este valid." : "The code is not valid.");
      return;
    }
    leave("/");
  }

  return (
    <form onSubmit={onSubmit}>
      {error && <div className="notice err" role="alert">{error}</div>}
      <label className="field">
        <span>{backup ? (ro ? "Cod de rezervă" : "Backup code") : ro ? "Codul de 6 cifre din aplicația de autentificare" : "6-digit code from your authenticator app"}</span>
        <input type="text" name="code" inputMode={backup ? "text" : "numeric"} autoComplete="one-time-code" required autoFocus />
      </label>
      {!backup && <label className="check"><input type="checkbox" name="trust" /> {ro ? "Ține minte acest dispozitiv 30 de zile" : "Trust this device for 30 days"}</label>}
      <button className="btn primary block" type="submit" disabled={busy}>{ro ? "Verifică" : "Verify"}</button>
      <button type="button" className="link as-alt" onClick={() => setBackup(!backup)}>
        {backup ? (ro ? "Folosește aplicația de autentificare" : "Use the authenticator app") : ro ? "Folosește un cod de rezervă" : "Use a backup code"}
      </button>
    </form>
  );
}
