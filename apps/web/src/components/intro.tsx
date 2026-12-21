"use client";

import { type CSSProperties, useEffect, useRef } from "react";

/**
 * The opening of the app: once per browser tab, on a full load.
 *
 * - 0 to 0.95 s: on a dark slate screen the building mark draws itself stroke by stroke, a
 *   foundation line extends under it, and "Trackr", the organization and the date appear.
 * - It holds until 1.05 s and until the page's content has arrived (3 s at most), so the screen
 *   never lifts onto an empty page.
 * - Then the screen slides up like a shutter, its lower edge the same accent line; the mark flies
 *   into the sidebar logo; the page settles in, its headline tiles rising one after another, figures
 *   counting up to their values, trend lines drawing and bars growing. 1.3 s later it is done.
 *
 * The drawing runs in CSS from the first paint. Everything else starts in one frame from one
 * attribute and moves with transform and opacity, which the browser animates off the main thread,
 * so the parts stay in step while the page's script is busy. Any click or key ends it at once. If
 * the script never runs, the screen fades after 4 s. It does not play when reduced motion is asked for, or under test
 * automation unless the tab's localStorage has trackr.intro=force.
 */

const KEY = "trackr.intro";

/** Runs before the first paint (inline in the HTML): decides whether the opening plays. */
export const INTRO_DECIDE = `try{var d=document.documentElement;if(!sessionStorage.getItem("${KEY}")&&!matchMedia("(prefers-reduced-motion: reduce)").matches&&(!navigator.webdriver||localStorage.getItem("${KEY}")==="force")){d.setAttribute("data-intro","");sessionStorage.setItem("${KEY}","1")}}catch(e){}`;

// Times on the opening's own clock: from when its CSS animations start, at the browser's first frame.
const HOLD_END = 1050; // the earliest lift: drawing done, names read
const LIFT_LATEST = 3000; // lift even if the page's content is still loading
const SETTLE = 1300; // from the lift until everything is in place

// The building mark as nine strokes on the 22-unit grid of the sidebar logo, drawn in this order.
// Each stroke grows with a transform, which the browser animates off the main thread, so the drawing
// stays smooth while the page's script is starting.
const U = 80 / 22;
const T = 2.4;
type Seg = [x1: number, y1: number, x2: number, y2: number, delay: number, dur: number];
const SEGS: Seg[] = [
  [3, 20, 19, 20, 60, 320], // ground
  [5, 20, 5, 9, 200, 300], // left wall, upward
  [17, 20, 17, 9, 230, 300], // right wall, upward
  [5, 9, 17, 9, 420, 260], // beam
  [5, 14.5, 17, 14.5, 520, 220], // floor
  [11, 9, 11, 20, 560, 220], // mullion, downward
  [7, 9, 7, 5, 620, 160], // roof, left post
  [7, 5, 15, 5, 700, 180], // roof, top
  [15, 5, 15, 9, 800, 140], // roof, right post
];
function segStyle([x1, y1, x2, y2, delay, dur]: Seg): CSSProperties {
  const h = y1 === y2;
  const left = Math.min(x1, x2) * U - T / 2, top = Math.min(y1, y2) * U - T / 2;
  const len = (h ? Math.abs(x2 - x1) : Math.abs(y2 - y1)) * U + T;
  const origin = h ? (x2 >= x1 ? "0% 50%" : "100% 50%") : y2 >= y1 ? "50% 0%" : "50% 100%";
  return { left, top, width: h ? len : T, height: h ? T : len, transformOrigin: origin, animationName: h ? "intro-seg-x" : "intro-seg-y", animationDelay: `${delay}ms`, animationDuration: `${dur}ms` };
}

export function Intro({ title, org, when }: { title: string; org: string; when: string }) {
  const markRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (!root.hasAttribute("data-intro")) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let lifted = false;
    let ended = false;
    let skipped = false;
    let raf = 0;
    // The opening's clock: the screen's own fallback fade, which starts at the first frame and runs
    // (in its 4 s delay) until the lift. The strokes' animations may be over before this script runs.
    const clockAnim = document.querySelector(".intro")?.getAnimations()[0];
    const clock = () => (typeof clockAnim?.currentTime === "number" ? clockAnim.currentTime : 0);
    const pageReady = () => !!document.querySelector(".page-frame > :not(.route-loading)") && !document.querySelector(".page-frame > .route-loading");

    const end = () => {
      if (ended) return;
      ended = true;
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      for (const a of ["data-intro", "data-intro-lift", "data-intro-skip"]) root.removeAttribute(a);
    };

    // Everything that moves at the lift starts in the same frame, from one attribute, and moves with
    // transform and opacity, so it stays in step however busy the page's script is.
    const lift = () => {
      if (lifted) return;
      lifted = true;
      const mark = markRef.current?.getBoundingClientRect();
      const logo = document.querySelector(".side .brand svg")?.getBoundingClientRect();
      if (mark?.width && logo?.width) {
        root.style.setProperty("--fly-x", `${logo.left + logo.width / 2 - (mark.left + mark.width / 2)}px`);
        root.style.setProperty("--fly-y", `${logo.top + logo.height / 2 - (mark.top + mark.height / 2)}px`);
        root.style.setProperty("--fly-k", `${logo.width / mark.width}`);
      }
      root.setAttribute("data-intro-lift", "");
      timers.push(setTimeout(countUp, skipped ? 0 : 90));
      timers.push(setTimeout(end, skipped ? 260 : SETTLE));
    };

    const watch = () => {
      if (ended || lifted) return;
      const t = clock();
      if ((t >= HOLD_END && pageReady()) || t >= LIFT_LATEST) lift();
      else raf = requestAnimationFrame(watch);
    };
    watch();

    const skip = () => {
      if (ended) return;
      skipped = true;
      root.setAttribute("data-intro-skip", "");
      if (!lifted) lift();
      else { timers.forEach(clearTimeout); timers.push(setTimeout(end, 260)); }
    };
    const onKey = (e: KeyboardEvent) => { if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) skip(); };
    window.addEventListener("pointerdown", skip, { once: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", onKey);
      end();
    };
  }, []);

  return (
    <div className="intro" aria-hidden>
      <div className="intro-bg"><div className="intro-edge" /></div>
      <div className="intro-stage">
        <div className="intro-mark" ref={markRef}>
          {SEGS.map((g, i) => <i key={i} style={segStyle(g)} />)}
        </div>
        <div className="intro-rule" />
        <div className="intro-words">
          <div className="intro-title">{title}</div>
          <div className="intro-org">{org}</div>
          <div className="intro-when">{when}</div>
        </div>
      </div>
    </div>
  );
}

/**
 * The headline figures count from zero to their value in 700 ms. The text is read from the page
 * and written back exactly as it was, so the final figure is always the one the server rendered.
 */
function countUp() {
  const nodes = [...document.querySelectorAll<HTMLElement>(".headline .hl-val")].slice(0, 8);
  const ro = (document.querySelector(".shell")?.getAttribute("lang") ?? "en") === "ro";
  const items = nodes.flatMap((el) => {
    const text = el.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE) return [];
    const raw = text.textContent ?? "";
    const m = /^([^\d-]*)(-?[\d.,\s\u00a0\u202f]*\d)(.*)$/.exec(raw);
    if (!m) return [];
    const [, pre, num, post] = m;
    const dec = ro ? "," : ".";
    const lastDec = num!.lastIndexOf(dec);
    const decimals = lastDec >= 0 && /^\d+$/.test(num!.slice(lastDec + 1)) ? num!.length - lastDec - 1 : 0;
    const value = Number(num!.replace(/[^\d,.-]/g, "").replace(ro ? /\./g : /,/g, "").replace(",", "."));
    if (!Number.isFinite(value) || value === 0) return [];
    const fmt = new Intl.NumberFormat(ro ? "ro-RO" : "en-GB", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    return [{ text, raw, pre: pre!, post: post!, value, fmt }];
  });
  if (!items.length) return;
  const start = performance.now();
  const ease = (t: number) => 1 - Math.pow(1 - t, 3);
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / 700);
    for (const i of items) i.text.textContent = t >= 1 ? i.raw : i.pre + i.fmt.format(i.value * ease(t)) + i.post;
    if (t < 1 && !document.documentElement.hasAttribute("data-intro-skip")) requestAnimationFrame(tick);
    else for (const i of items) i.text.textContent = i.raw;
  };
  requestAnimationFrame(tick);
}
