"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./icons";

export interface NavItem { href: string; label: string; icon: string; group?: string }

export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  let group: string | undefined;
  return (
    <nav aria-label="Main">
      {items.flatMap((i) => {
        const on = i.href === "/" ? path === "/" : path.startsWith(i.href);
        const head = i.group && i.group !== group ? <div key={`g-${i.group}`} className="grp">{i.group}</div> : null;
        group = i.group ?? group;
        const link = (
          <Link key={i.href} href={i.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
            <Icon name={i.icon} /> {i.label}
          </Link>
        );
        return head ? [head, link] : [link];
      })}
    </nav>
  );
}
