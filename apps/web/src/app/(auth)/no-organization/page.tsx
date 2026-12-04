import { signOutAction } from "@/lib/actions";

export default function NoOrganization() {
  return (
    <div className="center">
      <div className="authbox">
        <div className="card">
          <h1>No organization</h1>
          <p className="muted">Your account is not a member of any organization yet. Ask an owner to add you.</p>
          <form action={signOutAction}>
            <button className="btn" type="submit">Sign out</button>
          </form>
        </div>
      </div>
    </div>
  );
}
