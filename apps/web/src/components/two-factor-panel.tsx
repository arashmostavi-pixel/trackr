"use client";

import QRCode from "qrcode";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Turn two-factor authentication on (scan, then confirm with a code) or off. */
export function TwoFactorPanel({ enabled }: { enabled: boolean }) {
  const [step, setStep] = useState<"idle" | "scan">("idle");
  const [qr, setQr] = useState("");
  const [uri, setUri] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setBusy(true);
    setError(null);
    const res = await authClient.twoFactor.enable({ password });
    setBusy(false);
    if (res.error || !res.data || !("totpURI" in res.data)) return setError(res.error?.message ?? "Could not start setup");
    setUri(res.data.totpURI);
    setCodes(res.data.backupCodes ?? []);
    setQr(await QRCode.toDataURL(res.data.totpURI, { margin: 1, width: 180 }));
    setStep("scan");
  }

  async function confirm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get("code")).trim();
    setBusy(true);
    setError(null);
    const res = await authClient.twoFactor.verifyTotp({ code });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? "The code is not valid");
    window.location.reload();
  }

  async function disable(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get("password"));
    setBusy(true);
    setError(null);
    const res = await authClient.twoFactor.disable({ password });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? "Could not turn off");
    window.location.reload();
  }

  return (
    <div>
      {error && <div className="notice err" role="alert">{error}</div>}
      {step === "scan" ? (
        <div className="grid g2">
          <div>
            <p>1. Scan this code with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password).</p>
            {qr && <img src={qr} width={180} height={180} alt="Two-factor setup QR code" />}
            <p className="muted small" style={{ wordBreak: "break-all" }}>{uri}</p>
            <form className="bar" onSubmit={confirm}>
              <label htmlFor="code">2. Enter the 6-digit code</label>
              <input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" required style={{ width: 110 }} />
              <button className="btn primary" type="submit" disabled={busy}>Confirm</button>
            </form>
          </div>
          <div>
            <p>Backup codes. Each works once if you lose your phone. Store them somewhere safe; they are not shown again.</p>
            <pre className="card" style={{ fontFamily: "var(--mono)", margin: 0 }}>{codes.join("\n")}</pre>
          </div>
        </div>
      ) : (
        <form className="bar" onSubmit={enabled ? disable : start}>
          <label htmlFor="pw">Password</label>
          <input id="pw" name="password" type="password" autoComplete="current-password" required />
          <button className={enabled ? "btn danger" : "btn primary"} type="submit" disabled={busy}>
            {enabled ? "Turn off two-factor" : "Turn on two-factor"}
          </button>
        </form>
      )}
    </div>
  );
}
