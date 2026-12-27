"use client";

import { useEffect } from "react";
import { WordmarkLetters } from "@/components/logo";

/**
 * The opening of the app: once per browser tab, on a full load.
 *
 * One rule: the wordmark only ever sits on near-black. It is printed on the near-black sheet and
 * leaves with it; it never crosses the blue bands or the page. The sidebar's own logo is already in
 * place underneath.
 *
 * - Opened directly: the letters of the wordmark rise in the middle, then the organization and the date.
 * - Coming from sign-in: the wordmark is already where the sidebar logo is (components/auth-stage.tsx
 *   put it there), so nothing moves between the two pages. The organization and the date show only
 *   when the page keeps you waiting.
 * - Once the page's content is here, the sheet sweeps up, left side first, and three flat bands of
 *   blue trail it. The page below is finished: no figure counts up, no line draws itself.
 *
 * It starts in CSS from the first paint and moves with transform only. Any click or key ends it at
 * once. After 2 s of waiting it says that it is loading. If the script never runs, the screen fades
 * after 8 s. It does not play when reduced motion is asked for, or under test automation unless the
 * tab's localStorage has trackr.intro=force.
 */

const KEY = "trackr.intro";

/** Runs before the first paint (inline in the HTML): decides whether the opening plays. */
export const INTRO_DECIDE = `try{var d=document.documentElement;var n=sessionStorage.getItem("trackr.entry");sessionStorage.removeItem("trackr.entry");if(!sessionStorage.getItem("${KEY}")&&!matchMedia("(prefers-reduced-motion: reduce)").matches&&(!navigator.webdriver||localStorage.getItem("${KEY}")==="force")){d.setAttribute("data-intro",n?"signed":"");sessionStorage.setItem("${KEY}","1")}}catch(e){}`;

// Times on the opening's own clock: from when its CSS animations start, at the browser's first frame.
const HOLD = 1050; // opened directly: long enough to read the names
const HOLD_SIGNED = 200; // from sign-in: the wordmark has been there all along
const NAMES_AT = 700; // from sign-in: when the names appear (globals.css has the same number)
const NAMES_READ = 1500; // once they have started to appear, stay until they can be read
const LIFT_LATEST = 7000; // lift even if the page's content is still loading
const SETTLE = 800; // from the lift until the last band has left

export function Intro({ org, when, waiting }: { org: string; when: string; waiting: string }) {
  useEffect(() => {
    const root = document.documentElement;
    // Sign-in has no account yet to ask: it speaks the language this browser last used here.
    try { localStorage.setItem("trackr.lang", document.querySelector(".shell")?.getAttribute("lang") ?? ""); } catch { /* storage off */ }
    if (!root.hasAttribute("data-intro")) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const signed = root.getAttribute("data-intro") === "signed";
    let lifted = false;
    let raf = 0;
    // The opening's clock: the screen's own fallback fade, which starts at the first frame and runs
    // (in its delay) until the lift.
    const clockAnim = document.querySelector(".intro")?.getAnimations()[0];
    const clock = () => (typeof clockAnim?.currentTime === "number" ? clockAnim.currentTime : 0);
    const pageReady = () => !!document.querySelector(".page-frame > :not(.route-loading)") && !document.querySelector(".page-frame > .route-loading");

    const end = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      for (const a of ["data-intro", "data-intro-lift", "data-intro-skip"]) root.removeAttribute(a);
    };
    const lift = (ms: number) => {
      lifted = true;
      cancelAnimationFrame(raf);
      // names that have not appeared by now stay away, rather than flash up on a leaving sheet
      root.setAttribute("data-intro-lift", signed && clock() < NAMES_AT + 200 ? "plain" : "");
      clearTimeout(timer);
      timer = setTimeout(end, ms);
    };

    let readyAt: number | null = null;
    const watch = () => {
      const t = clock();
      if (readyAt == null && pageReady()) readyAt = t;
      const hold = !signed ? HOLD : readyAt != null && readyAt > NAMES_AT ? NAMES_READ : HOLD_SIGNED;
      if ((readyAt != null && t >= hold) || t >= LIFT_LATEST) lift(SETTLE);
      else raf = requestAnimationFrame(watch);
    };
    watch();

    const skip = () => { root.setAttribute("data-intro-skip", ""); if (lifted || pageReady()) lift(260); };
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
      {["oklch(0.8 0.06 254)", "oklch(0.6 0.115 254)", "oklch(0.45 0.13 254)"].map((fill, i) => (
        <div key={fill} className="intro-sheet" style={{ "--b": 3 - i } as React.CSSProperties}><Sheet fill={fill} /></div>
      ))}
      {/* the screen itself, with everything printed on it */}
      <div className="intro-sheet">
        <Sheet fill="oklch(0.18 0.005 254)" />
        <div className="intro-stage">
          <div className="intro-mark"><WordmarkLetters height={52} /></div>
          <div className="intro-words">
            <div className="intro-org">{org}</div>
            <div className="intro-when">{when}</div>
            <div className="intro-waiting">{waiting}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A flat sheet, taller than the screen, with a slanted wave as lower edge. */
function Sheet({ fill }: { fill: string }) {
  return <svg viewBox="0 0 1000 1600" preserveAspectRatio="none"><path fill={fill} d="M0 0H1000V1560C840 1600 700 1420 540 1330S260 1250 0 1020Z" /></svg>;
}
