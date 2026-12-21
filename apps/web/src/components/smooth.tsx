"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * While the page scrolls under a still mouse, a transparent layer covers it, so rows passing under
 * the cursor do not light up one after another and charts do not handle mouse events: scrolling
 * stops repainting the page on every frame. The layer goes the moment the mouse moves or presses. Showing one fixed element costs almost nothing; switching a class on the page
 * root instead made the browser recalculate the style of every element twice per scroll.
 * Measured with a 4x slower processor, slow frames while scrolling fell from 10% to 0% on the
 * overview, from 9% to 0% on the tenants list and from 6% to 2% on risks.
 */
export function ScrollCalm() {
  const veil = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let mouse = true;
    let lastScroll = 0;
    let at = { x: -1, y: -1 }; // where the pointer was when the layer appeared
    const shown = () => veil.current?.style.display === "block";
    const off = () => { clearTimeout(timer); timer = undefined; if (veil.current) veil.current.style.display = "none"; };
    let pointer = { x: -1, y: -1 };
    const onScroll = () => {
      const now = performance.now();
      const continuing = now - lastScroll < 120;
      lastScroll = now;
      // Touch has no hover to repaint, and a single scroll (a jump to an anchor, a resize) is not
      // worth covering: only continuous scrolling with a mouse or trackpad brings the layer.
      if (!mouse || (!continuing && !timer)) return;
      if (!timer && veil.current) { veil.current.style.display = "block"; at = pointer; }
      clearTimeout(timer);
      timer = setTimeout(off, 110);
    };
    // The layer steps aside as soon as the mouse really moves, so a click after scrolling reaches
    // its target: the browser hit-tests the press after the move has removed the layer.
    const onMove = (e: PointerEvent) => {
      mouse = e.pointerType === "mouse";
      pointer = { x: e.clientX, y: e.clientY };
      if (shown() && (Math.abs(e.clientX - at.x) > 1 || Math.abs(e.clientY - at.y) > 1)) off();
    };
    // A press that lands on the layer (a tap during trackpad momentum, a click right after the
    // page scrolled a button into view) is passed on: the layer goes, the element underneath gets
    // focus at once and the click when the press ends. Nothing is ever swallowed.
    let rescue: { target: HTMLElement; until: number } | null = null;
    const onDown = (e: PointerEvent) => {
      mouse = e.pointerType === "mouse";
      const onVeil = e.target === veil.current;
      off();
      rescue = null;
      if (!onVeil) return;
      const target = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      if (!target || target === veil.current) return;
      const focusable = target.closest<HTMLElement>("input, select, textarea, button, a[href], [tabindex]");
      focusable?.focus({ preventScroll: true });
      rescue = { target, until: performance.now() + 1500 };
    };
    const onClick = (e: MouseEvent) => {
      const r = rescue;
      rescue = null;
      if (!r || performance.now() > r.until || (e.target instanceof Node && r.target.contains(e.target))) return;
      // the browser aimed this click at a common ancestor of the layer and the element: redirect it
      e.stopImmediatePropagation();
      e.preventDefault();
      r.target.click();
    };
    window.addEventListener("click", onClick, { capture: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pointermove", onMove, { capture: true, passive: true });
    window.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pointermove", onMove, { capture: true });
      window.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("click", onClick, { capture: true });
      off();
    };
  }, []);
  return <div ref={veil} className="scroll-veil" aria-hidden />;
}

/**
 * A thin bar along the top edge that starts the moment a link inside the app is clicked and
 * completes when the new page is on screen. It waits 120 ms before showing, so fast pages never
 * show it. It animates only transform and opacity, which the browser runs off the main thread,
 * so it keeps moving while the page is being built.
 */
export function NavProgress() {
  const path = usePathname();
  const search = useSearchParams();
  const bar = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const safety = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download") || a.origin !== location.origin) return;
      if (a.pathname.startsWith("/api/") || a.pathname === location.pathname && a.search === location.search) return;
      start();
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => { if (running.current) finish(); }, [path, search]);

  function start() {
    const el = bar.current;
    if (!el) return;
    running.current = true;
    el.getAnimations().forEach((x) => x.cancel());
    el.animate([{ transform: "scaleX(0.04)", opacity: 1 }, { transform: "scaleX(0.6)", opacity: 1, offset: 0.4 }, { transform: "scaleX(0.9)", opacity: 1 }],
      { duration: 4000, delay: 120, easing: "cubic-bezier(0.1, 0.6, 0.2, 1)", fill: "both" });
    clearTimeout(safety.current);
    safety.current = setTimeout(finish, 12_000);
  }
  function finish() {
    const el = bar.current;
    running.current = false;
    clearTimeout(safety.current);
    if (!el) return;
    const now = el.getAnimations()[0];
    const t = now?.currentTime;
    const shown = typeof t === "number" && t > 120;
    const from = getComputedStyle(el).transform;
    el.getAnimations().forEach((x) => x.cancel());
    if (!shown) return;
    el.animate([{ transform: from === "none" ? "scaleX(0.6)" : from, opacity: 1 }, { transform: "scaleX(1)", opacity: 1, offset: 0.5 }, { transform: "scaleX(1)", opacity: 0 }],
      { duration: 360, easing: "ease-out", fill: "none" });
  }

  return <div ref={bar} className="nav-progress" aria-hidden />;
}
