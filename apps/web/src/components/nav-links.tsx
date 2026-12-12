"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "./icons";

export interface NavItem { href: string; label: string; icon: string; group?: string }

/**
 * The sidebar. A click marks the new tab at once, before the page arrives, so the menu
 * never feels stuck; every tab is prefetched while the sidebar is on screen.
 */
export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => setPending(null), [path]);
  const current = pending ?? path;
  let group: string | undefined;
  return (
    <nav aria-label="Main">
      {items.flatMap((i) => {
        const on = i.href === "/" ? current === "/" : current.startsWith(i.href);
        const head = i.group && i.group !== group ? <div key={`g-${i.group}`} className="grp">{i.group}</div> : null;
        group = i.group ?? group;
        const link = (
          <Link
            key={i.href} href={i.href} prefetch className={on ? "on" : undefined} aria-current={on ? "page" : undefined}
            onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) setPending(i.href); }}
          >
            <Icon name={i.icon} /> <span>{i.label}</span>
          </Link>
        );
        return head ? [head, link] : [link];
      })}
    </nav>
  );
}
