"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * A link for rows of long tables. A table of 200 tenants holds 200 links; prefetching each as it
 * scrolls into view keeps the browser busy while scrolling. This one fetches its page when the
 * pointer or keyboard reaches it, usually 100 to 300 ms before the click.
 */
export function RowLink({ href, onMouseEnter, onFocus, onTouchStart, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  const warm = () => { try { router.prefetch(href, { kind: "full" }); } catch { /* offline or not a route */ } };
  return (
    <Link {...rest} href={href} prefetch={false}
      onMouseEnter={(e) => { warm(); onMouseEnter?.(e); }}
      onFocus={(e) => { warm(); onFocus?.(e); }}
      onTouchStart={(e) => { warm(); onTouchStart?.(e); }} />
  );
}
