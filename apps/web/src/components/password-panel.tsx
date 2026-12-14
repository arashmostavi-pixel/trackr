"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Change your own password. Other devices are signed out. */
export function PasswordPanel({ locale = "en" }: { locale?: "en" | "ro" }) {
  const say = (en: string, ro: string) => (locale === "ro" ? ro : en);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const next = String(f.get("next"));
    if (next.length < 12) return setMsg({ ok: false, text: say("The new password must be at least 12 characters.", "Parola nouă trebuie să aibă cel puțin 12 caractere.") });
    if (next !== String(f.get("again"))) return setMsg({ ok: false, text: say("The two new passwords do not match.", "Cele două parole noi nu coincid.") });
    setBusy(true);
    const res = await authClient.changePassword({ currentPassword: String(f.get("current")), newPassword: next, revokeOtherSessions: true });
    setBusy(false);
    if (res.error) return setMsg({ ok: false, text: res.error.message ?? say("The password could not be changed.", "Parola nu a putut fi schimbată.") });
    form.reset();
    setMsg({ ok: true, text: say("Password changed. Other devices were signed out.", "Parola a fost schimbată. Celelalte dispozitive au fost deconectate.") });
  }

  return (
    <form onSubmit={onSubmit}>
      {msg && <div className={`notice ${msg.ok ? "ok" : "err"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
      <div className="bar">
        <input type="password" name="current" placeholder={say("Current password", "Parola actuală")} aria-label={say("Current password", "Parola actuală")} autoComplete="current-password" required />
        <input type="password" name="next" placeholder={say("New password (12+ characters)", "Parolă nouă (minimum 12 caractere)")} aria-label={say("New password", "Parolă nouă")} autoComplete="new-password" minLength={12} required />
        <input type="password" name="again" placeholder={say("New password again", "Parola nouă din nou")} aria-label={say("New password again", "Parola nouă din nou")} autoComplete="new-password" minLength={12} required />
        <button className="btn" type="submit" disabled={busy}>{say("Change password", "Schimbă parola")}</button>
      </div>
    </form>
  );
}
