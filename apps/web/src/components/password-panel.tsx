"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Change your own password. Other devices are signed out. */
export function PasswordPanel() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const next = String(f.get("next"));
    if (next.length < 12) return setMsg({ ok: false, text: "The new password must be at least 12 characters." });
    if (next !== String(f.get("again"))) return setMsg({ ok: false, text: "The two new passwords do not match." });
    setBusy(true);
    const res = await authClient.changePassword({ currentPassword: String(f.get("current")), newPassword: next, revokeOtherSessions: true });
    setBusy(false);
    if (res.error) return setMsg({ ok: false, text: res.error.message ?? "The password could not be changed." });
    form.reset();
    setMsg({ ok: true, text: "Password changed. Other devices were signed out." });
  }

  return (
    <form onSubmit={onSubmit}>
      {msg && <div className={`notice ${msg.ok ? "ok" : "err"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</div>}
      <div className="bar">
        <input type="password" name="current" placeholder="Current password" aria-label="Current password" autoComplete="current-password" required />
        <input type="password" name="next" placeholder="New password (12+ characters)" aria-label="New password" autoComplete="new-password" minLength={12} required />
        <input type="password" name="again" placeholder="New password again" aria-label="New password again" autoComplete="new-password" minLength={12} required />
        <button className="btn" type="submit" disabled={busy}>Change password</button>
      </div>
    </form>
  );
}
