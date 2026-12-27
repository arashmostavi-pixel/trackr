"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { WordmarkLetters } from "@/components/logo";

/**
 * The screens before the app: sign-in and the two-factor code.
 *
 * - 0 to 0.8 s: near-black, the letters of the wordmark rise into place in the middle.
 * - Then flat bands of blue sweep up from the lower left and settle into a calm curve, the wordmark
 *   moves to the corner, and the form arrives on a sheet with a curved edge.
 * - From sign-in to the code the bands flow to another shape.
 * - Once signed in the field is cleared, not covered: the bands sink off the bottom, the sheet leaves
 *   to its side, and the wordmark makes one short move over plain near-black to the exact place of
 *   the sidebar logo. The app's own opening (components/intro.tsx) starts from that same picture.
 *
 * The wordmark never sits on anything but near-black.
 *
 * The bands are drawn on a canvas and only while they move; at rest nothing runs. Any key or click
 * finishes the opening at once. With reduced motion, or under test automation, everything is in its
 * final place from the start.
 */

type Lang = "en" | "ro";
const Stage = createContext<{ lang: Lang; leave: (to: string) => void }>({ lang: "en", leave: (to) => { window.location.href = to; } });
export const useAuthStage = () => useContext(Stage);

const HOLD = 820; // the wordmark alone
const SWEEP = 1500;
const FLOW = 1000; // from one screen to the next
// Leaving: the lowest band goes first.
const CLEAR_AT = 60;
const CLEAR = 440;
const CLEAR_STEP = 20;
const LEAVE = CLEAR_AT + CLEAR + (5 - 1) * CLEAR_STEP;

// Flat colours only. The first is the field itself; the bands go from deep to light and back.
const FIELD = "oklch(0.18 0.005 254)";
const BANDS = ["oklch(0.3 0.09 254)", "oklch(0.45 0.13 254)", "oklch(0.6 0.115 254)", "oklch(0.8 0.06 254)", FIELD];

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const outQuart = (t: number) => 1 - (1 - t) ** 4;
const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Where band `i` rests at `u` (0 left, 1 right), as a share of the field's height. */
function rest(shape: 0 | 1, i: number, u: number, wide: boolean) {
  // On a phone the field is short: thinner bands that leave the wordmark and the title clear.
  if (!wide) return shape === 0
    ? 0.235 + 0.2 * inOut(u) + 0.045 * Math.sin(2 * Math.PI * (u * 1.05 + 0.08) + i * 0.24) + i * (0.05 + 0.025 * u)
    : 0.47 - 0.26 * inOut(u) + 0.04 * Math.sin(2 * Math.PI * (u * 0.9 + 0.55) + i * 0.3) + i * (0.045 + 0.03 * u);
  if (shape === 0) {
    const thick = 0.075 + 0.035 * Math.sin(Math.PI * (u * 0.9 + 0.1));
    return 0.1 + 0.34 * inOut(u) + 0.075 * Math.sin(2 * Math.PI * (u * 1.05 + 0.08) + i * 0.24) + i * thick;
  }
  const thick = 0.07 + 0.05 * u;
  return 0.4 - 0.3 * inOut(u) + 0.05 * Math.sin(2 * Math.PI * (u * 0.9 + 0.55) + i * 0.3) + i * thick;
}

export function AuthStage({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [lang, setLang] = useState<Lang>("en");
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const shape = useRef({ from: 0 as 0 | 1, to: 0 as 0 | 1, at: -Infinity });
  const api = useRef({ run: () => {}, leave: (to: string) => { window.location.href = to; } });

  // The language last used in the app on this browser; before that, Romanian for Romanian browsers and
  // English otherwise.
  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem("trackr.lang"); } catch { /* storage off */ }
    const l: Lang = last === "ro" || last === "en" ? last : navigator.language.toLowerCase().startsWith("ro") ? "ro" : "en";
    setLang(l);
    document.documentElement.lang = l;
  }, []);

  useEffect(() => {
    const to = path === "/two-factor" ? 1 : 0;
    if (shape.current.to === to) return;
    const first = shape.current.at === -Infinity && rootRef.current?.dataset.phase === "splash";
    shape.current = first ? { from: to, to, at: -Infinity } : { from: shape.current.to, to, at: performance.now() };
    api.current.run();
  }, [path]);

  useEffect(() => {
    const root = rootRef.current!;
    const canvas = canvasRef.current!;
    const g = canvas.getContext("2d")!;
    let force = false;
    try { force = localStorage.getItem("trackr.intro") === "force"; } catch { /* storage off */ }
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches || (navigator.webdriver && !force);
    let W = 0, H = 0, raf = 0;
    let sweepAt = still ? -Infinity : Infinity;
    let leaveAt = Infinity;
    const timers: ReturnType<typeof setTimeout>[] = [];

    const below = (edge: (u: number) => number, colour: string) => {
      g.fillStyle = colour;
      g.beginPath();
      g.moveTo(0, H);
      for (let k = 0; k <= 64; k++) g.lineTo((k / 64) * W, edge(k / 64));
      g.lineTo(W, H);
      g.fill();
    };

    const draw = (now: number) => {
      const sweep = clamp((now - sweepAt) / SWEEP);
      const flow = still ? 1 : inOut(clamp((now - shape.current.at) / FLOW));
      const leaving = leaveAt !== Infinity;
      const gone = (delay: number) => (leaving ? inOut(clamp((now - leaveAt - CLEAR_AT - delay) / CLEAR)) : 0);
      const panel = panelRef.current!;
      const wide = panel.offsetLeft > 40;
      const field = wide ? H : panel.offsetTop;
      g.fillStyle = FIELD;
      g.fillRect(0, 0, W, H);
      if (sweep > 0) {
        BANDS.forEach((colour, i) => below((u) => {
          // The left side leads, so each band crosses the screen as a diagonal before it settles.
          const e = outQuart(clamp((sweep - u * 0.16 - i * 0.055) / 0.62));
          return field * mix(rest(shape.current.from, i, u, wide), rest(shape.current.to, i, u, wide), flow) + (1 - e) * H * 1.35 + gone((BANDS.length - 1 - i) * CLEAR_STEP) * H * 1.15;
        }, colour));
        const e = outQuart(clamp((sweep - 0.24) / 0.6)) - gone(0);
        g.fillStyle = getComputedStyle(root).colorScheme === "dark" ? "oklch(0.24 0.008 254)" : "oklch(1 0 0)";
        g.beginPath();
        if (wide) {
          const x = panel.offsetLeft + (1 - e) * (W - panel.offsetLeft + 90);
          g.moveTo(W, 0);
          for (let k = 0; k <= 64; k++) { const v = k / 64; g.lineTo(x + 34 * Math.sin(Math.PI * (v * 1.25 + 0.1 + 0.25 * flow * (shape.current.to - 0.5))) * (1 + (1 - e) * 1.5), v * H); }
          g.lineTo(W, H);
        } else {
          const y = panel.offsetTop + (1 - e) * (H - panel.offsetTop + 60);
          g.moveTo(0, H);
          for (let k = 0; k <= 64; k++) { const u = k / 64; g.lineTo(u * W, y + 15 * Math.sin(Math.PI * (u * 1.5 + 0.35)) * (1 + (1 - e) * 1.5)); }
          g.lineTo(W, H);
        }
        g.fill();
      }
      // Until the last step is really drawn: a frame can carry a time from just before leaveAt.
      return (sweep < 1 && sweepAt !== Infinity) || flow < 1 || (leaving && now - leaveAt < LEAVE);
    };

    let away = () => {};
    const tick = (now: number) => {
      raf = draw(now) ? requestAnimationFrame(tick) : 0;
      if (!raf && leaveAt !== Infinity) away(); // the field is plain near-black: change page
    };
    const run = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const size = () => {
      W = root.clientWidth; H = root.clientHeight;
      const k = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(W * k); canvas.height = Math.round(H * k);
      g.setTransform(k, 0, 0, k, 0, 0);
      draw(performance.now());
    };
    const start = () => {
      if (root.dataset.phase !== "splash") return;
      root.dataset.phase = still ? "rest" : "in";
      if (!still) { sweepAt = performance.now(); run(); timers.push(setTimeout(() => { if (root.dataset.phase === "in") root.dataset.phase = "rest"; }, SWEEP + 300)); }
    };
    const skip = () => {
      if (still || leaveAt !== Infinity || (sweepAt !== Infinity && performance.now() - sweepAt > SWEEP)) return;
      timers.forEach(clearTimeout);
      root.dataset.phase = "rest";
      sweepAt = -Infinity;
      run();
    };
    api.current = {
      run,
      leave: (to) => {
        if (still) { window.location.href = to; return; }
        try { sessionStorage.removeItem("trackr.intro"); sessionStorage.setItem("trackr.entry", "1"); } catch { /* storage off */ }
        root.dataset.phase = "leave";
        sweepAt = Math.min(sweepAt, performance.now() - SWEEP);
        leaveAt = performance.now();
        run();
        away = () => { away = () => {}; window.location.href = to; };
        timers.push(setTimeout(() => away(), LEAVE + 700)); // a hidden tab draws no frames
      },
    };

    size();
    // The letters start at the first paint, before this script: wait only for what is left of them.
    const played = root.querySelector(".letters path")?.getAnimations()[0]?.currentTime;
    timers.push(setTimeout(start, still ? 0 : Math.max(0, HOLD - (typeof played === "number" ? played : 0))));
    const ro = new ResizeObserver(size);
    ro.observe(root);
    // The sheet follows the theme when the system switches between light and dark.
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", size);
    const onKey = (e: KeyboardEvent) => { if (!["Shift", "Control", "Alt", "Meta"].includes(e.key)) skip(); };
    window.addEventListener("pointerdown", skip);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      ro.disconnect();
      scheme.removeEventListener("change", size);
      window.removeEventListener("pointerdown", skip);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const ro = lang === "ro";
  const words = path === "/two-factor"
    ? { title: ro ? "Încă un pas" : "One more step", text: ro ? "Confirmă că ești tu." : "Confirm it is you." }
    : path === "/no-organization"
      ? { title: ro ? "Nicio organizație" : "No organization", text: ro ? "Contul tău nu este încă în nicio organizație." : "Your account is not in any organization yet." }
      : { title: ro ? "Bine ai revenit" : "Welcome back", text: ro ? "Știi exact ce deții." : "Know exactly what you own." };

  return (
    <Stage.Provider value={{ lang, leave: (to) => api.current.leave(to) }}>
      <div className="as" data-phase="splash" ref={rootRef} suppressHydrationWarning>
        <canvas ref={canvasRef} aria-hidden />
        <div className="as-mark"><WordmarkLetters height={17} /></div>
        <header className="as-hello" key={path}>
          <h1 aria-label={words.title}>{words.title.split(" ").map((w, i) => <span key={i} aria-hidden style={{ "--i": i } as React.CSSProperties}>{w} </span>)}</h1>
          <p>{words.text}</p>
        </header>
        <main className="as-panel" ref={panelRef}><div className="as-form" key={path}>{children}</div></main>
      </div>
    </Stage.Provider>
  );
}

/** A password field with a button that shows what was typed. */
export function PasswordField({ label, show, hide }: { label: string; show: string; hide: string }) {
  const [open, setOpen] = useState(false);
  return (
    <label className="field as-pass">
      <span>{label}</span>
      <input type={open ? "text" : "password"} name="password" autoComplete="current-password" autoCapitalize="none" spellCheck={false} required />
      <button type="button" className="as-eye" aria-label={open ? hide : show} aria-pressed={open} onClick={() => setOpen(!open)}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M1.8 9S4.4 4 9 4s7.2 5 7.2 5-2.600 5-7.2 5S1.800 9 1.800 9Z" /><circle cx="9" cy="9" r="2.100" />{!open && <path d="M3 15 15 3" />}
        </svg>
      </button>
    </label>
  );
}
