import { RowLink } from "./row-link";

/**
 * A tenant's name, linked to its profile. Anywhere a tenant is named, use this. Tenants are named
 * in long lists, so the profile is fetched on hover rather than when the name scrolls into view.
 */
export function TenantLink({ id, name, className, children }: { id: string | null | undefined; name: string; className?: string; children?: React.ReactNode }) {
  if (!id) return <>{children ?? name}</>;
  return <RowLink className={className ?? "link"} href={`/tenants/${id}`}>{children ?? name}</RowLink>;
}
