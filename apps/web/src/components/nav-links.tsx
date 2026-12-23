"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon } from "./icons";

export interface NavItem { href: string; label: string; icon: string; group?: string }

/**
 * The sidebar. A click marks the new tab at once, before the page arrives, so the menu never
 * feels stuck. Each tab's shell (down to its loading skeleton) is prefetched while the sidebar is on
 * screen, so a click shows the skeleton at once; the page's data is fetched when the pointer or
 * keyboard reaches the tab. Prefetching every tab in full made each page load render 15 pages on
 * the server, and on a fresh database two of them took 9 s, holding up the page asked for.
 */
export function NavLinks({ items }: { items: NavItem[] }) {
  const path = usePathname();
  const router = useRouter();
  const warm = (href: string) => { try { router.prefetch(href, { kind: "full" }); } catch { /* not a route */ } };
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    setPending(null);
    // On a phone the menu is one row that scrolls sideways: bring the open tab into view.
    const on = document.querySelector<HTMLElement>(".side nav a.on");
    const nav = on?.parentElement;
    if (on && nav && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }, [path]);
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
            key={i.href} href={i.href} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}
            onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) setPending(i.href); }}
            onMouseEnter={() => warm(i.href)} onFocus={() => warm(i.href)} onTouchStart={() => warm(i.href)}
          >
            <Icon name={i.icon} /> <span>{i.label}</span>
          </Link>
        );
        return head ? [head, link] : [link];
      })}
    </nav>
  );
}
