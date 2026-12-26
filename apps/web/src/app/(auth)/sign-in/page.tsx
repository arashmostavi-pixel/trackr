"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PasswordField, useAuthStage } from "@/components/auth-stage";
import { authClient } from "@/lib/auth-client";

export default function SignInPage() {
  const { lang, leave } = useAuthStage();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ro = lang === "ro";

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const res = await authClient.signIn.email({ email: String(f.get("email")), password: String(f.get("password")) });
    if (res.error) {
      setBusy(false);
      setError(res.error.status === 401 ? (ro ? "Emailul sau parola nu este corectă." : "The email or password is not right.")
        : res.error.status === 429 ? (ro ? "Prea multe încercări. Așteaptă un minut și încearcă din nou." : "Too many attempts. Wait a minute and try again.")
          : res.error.message ?? (ro ? "Autentificarea nu a reușit." : "Sign-in failed."));
      return;
    }
    if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) router.push("/two-factor");
    else leave("/");
  }

  return (
    <form onSubmit={onSubmit}>
      {error && <div className="notice err" role="alert">{error}</div>}
      <label className="field">
        <span>Email</span>
        <input type="email" name="email" autoComplete="username" required autoFocus />
      </label>
      <PasswordField label={ro ? "Parolă" : "Password"} show={ro ? "Arată parola" : "Show password"} hide={ro ? "Ascunde parola" : "Hide password"} />
      <button className="btn primary block" type="submit" disabled={busy}>
        {busy ? (ro ? "Se verifică" : "Checking") : ro ? "Intră în cont" : "Sign in"}
      </button>
    </form>
  );
}
