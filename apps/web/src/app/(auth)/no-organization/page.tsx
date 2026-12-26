"use client";

import { useAuthStage } from "@/components/auth-stage";
import { signOutAction } from "@/lib/actions";

export default function NoOrganization() {
  const ro = useAuthStage().lang === "ro";
  return (
    <form action={signOutAction}>
      <p style={{ marginTop: 0 }}>{ro ? "Cere unui proprietar al organizației să te adauge, apoi intră din nou în cont." : "Ask an owner of the organization to add you, then sign in again."}</p>
      <button className="btn block" type="submit">{ro ? "Ieși din cont" : "Sign out"}</button>
    </form>
  );
}
