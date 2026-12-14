import Link from "next/link";

/** A tenant's name, linked to its profile. Anywhere a tenant is named, use this. */
export function TenantLink({ id, name, className, children }: { id: string | null | undefined; name: string; className?: string; children?: React.ReactNode }) {
  if (!id) return <>{children ?? name}</>;
  return <Link className={className ?? "link"} href={`/tenants/${id}`}>{children ?? name}</Link>;
}
