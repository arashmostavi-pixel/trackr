"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CoachMarkdown, splitFollowUps } from "./coach-markdown";

type Locale = "en" | "ro";
interface Turn { role: "user" | "assistant"; content: string; tools?: string[]; steps?: string[]; error?: string; at?: number }
interface Conversation { id: string; title: string; updatedAt: number; turns: Turn[] }
interface State { configured: boolean; enabled: boolean; masked: boolean; canAdmin: boolean; memory: string }
interface Brief { text: string; href: string | null; tone: "bad" | "warn" | "good" | null }

const say = (l: Locale) => (en: string, ro: string) => (l === "ro" ? ro : en);

const TOOL = {
  en: { portfolio_summary: "portfolio figures", property_detail: "the property", monthly_pnl: "income and costs", find: "names", tenants: "tenants", tenant_detail: "the tenant", arrears: "late rent", lease_events: "lease ends", vacant_units: "empty units", insights: "insights", risk_overview: "risks", loans: "loans", scenario: "the scenario", risk_factors: "risk factors", liquidity: "the cash forecast", performance: "returns", optimisation: "optimisation", data_checks: "data checks", efactura: "e-Factura", bank: "bank matching" },
  ro: { portfolio_summary: "cifrele portofoliului", property_detail: "proprietatea", monthly_pnl: "veniturile și costurile", find: "numele", tenants: "chiriașii", tenant_detail: "chiriașul", arrears: "restanțele", lease_events: "expirările", vacant_units: "spațiile libere", insights: "recomandările", risk_overview: "riscurile", loans: "creditele", scenario: "scenariul", risk_factors: "factorii de risc", liquidity: "prognoza de numerar", performance: "randamentele", optimisation: "optimizarea", data_checks: "verificarea datelor", efactura: "e-Factura", bank: "banca" },
} as const;
/** Where each tool's figures live in the app, so a source can be checked in one click. */
const TOOL_PAGE: Record<string, string> = {
  portfolio_summary: "/", monthly_pnl: "/analysis/attribution", tenants: "/tenants", arrears: "/collections", lease_events: "/risk",
  vacant_units: "/properties", insights: "/insights", risk_overview: "/risk", loans: "/debt", scenario: "/analysis/stress",
  risk_factors: "/analysis/factors", liquidity: "/analysis/liquidity", performance: "/analysis/attribution", optimisation: "/analysis/optimize", data_checks: "/reports", efactura: "/efactura", bank: "/bank",
};

/** Questions to start from, for the page the user is on. */
function suggestions(path: string, l: Locale): string[] {
  const s = say(l);
  if (/^\/(properties|risk)\/[0-9a-f-]{36}/.test(path)) return [s("How is this property doing against the portfolio?", "Cum stă această proprietate față de portofoliu?"), s("Which leases here end in the next 12 months?", "Ce contracte de aici expiră în următoarele 12 luni?"), s("What would add the most value here?", "Ce ar adăuga cea mai multă valoare aici?")];
  if (/^\/tenants\/[0-9a-f-]{36}/.test(path)) return [s("Is this tenant paying on time?", "Plătește acest chiriaș la timp?"), s("What is this tenant's lease worth and when does it end?", "Cât valorează contractul acestui chiriaș și când expiră?"), s("How much of the rent depends on this tenant?", "Cât din chirie depinde de acest chiriaș?")];
  if (path.startsWith("/tenants") || path.startsWith("/collections")) return [s("Which tenants are behind on rent, and for how long?", "Ce chiriași au restanțe și de cât timp?"), s("Who are the largest tenants?", "Care sunt cei mai mari chiriași?"), s("Which active tenants have no email for reminders?", "Ce chiriași activi nu au email pentru notificări?")];
  if (path.startsWith("/debt") || path.startsWith("/analysis/debt")) return [s("Which loan is closest to breaching a covenant?", "Ce credit e cel mai aproape de încălcarea unei covenante?"), s("What happens to interest if rates rise 2 points?", "Ce se întâmplă cu dobânda dacă ratele cresc cu 2 puncte?"), s("What has to be refinanced in the next two years?", "Ce trebuie refinanțat în următorii doi ani?")];
  if (path.startsWith("/risk")) return [s("What are the three biggest risks right now?", "Care sunt cele mai mari trei riscuri acum?"), s("What should I do first in the action plan?", "Ce ar trebui să fac întâi din planul de acțiune?"), s("How much rent should I expect to lose next year?", "Câtă chirie ar trebui să mă aștept să pierd anul viitor?")];
  if (path.startsWith("/analysis/liquidity")) return [s("When could cash run short?", "Când ar putea să nu ajungă numerarul?"), s("Which months have the largest payments?", "Care luni au cele mai mari plăți?")];
  if (path.startsWith("/analysis/attribution")) return [s("What drove last year's return?", "Ce a determinat randamentul de anul trecut?"), s("Which property returned the least, and why?", "Ce proprietate a avut cel mai mic randament și de ce?")];
  if (path.startsWith("/analysis/optimize")) return [s("Which property should I review first, and why?", "Ce proprietate ar trebui să reanalizez întâi și de ce?"), s("How should I use 1 million EUR of spare cash?", "Cum ar trebui să folosesc 1 milion EUR disponibil?")];
  if (path.startsWith("/analysis")) return [s("What happens to the covenants in a severe downturn?", "Ce se întâmplă cu covenantele într-o recesiune severă?"), s("Which risk factor moves equity the most?", "Ce factor de risc mișcă cel mai mult capitalul propriu?"), s("Where is the biggest liquidity risk?", "Unde e cel mai mare risc de lichiditate?")];
  return [s("How is the portfolio doing?", "Cum merge portofoliul?"), s("What needs my attention this week?", "Ce necesită atenția mea săptămâna aceasta?"), s("Where is NOI below budget?", "Unde este NOI sub buget?")];
}

const MARK = (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 20h16M6 20V10h12v10M6 15h12M12 10v10M8.5 10V6.5h7V10" />
    <path d="M19 2.5l.6 1.4 1.4.6-1.4.6L19 6.5l-.6-1.4-1.4-.6 1.4-.6z" fill="currentColor" stroke="none" />
  </svg>
);

const newId = () => Math.random().toString(36).slice(2, 10);
const blank = (): Conversation => ({ id: newId(), title: "", updatedAt: Date.now(), turns: [] });

const I = {
  plus: <path d="M12 5v14M5 12h14" />,
  history: <path d="M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2" />,
  shield: <path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" />,
  grow: <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />,
  shrink: <path d="M9 4v5H4M15 20v-5h5M4 4l5 5M20 20l-5-5" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  bin: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  retry: <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
};
const Icon = ({ d, size = 16 }: { d: ReactNode; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);

interface Recognition { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null }
type RecognitionCtor = new () => Recognition;
const recognitionCtor = (): RecognitionCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/**
 * Ask Trackr, in the corner of every page. The button grows into the panel (a container transform),
 * and the panel shrinks back into it. The panel names the page it is on, says what it can and cannot
 * do, offers questions for the page, shows which figures it is reading while it works, keeps the
 * start of each answer in view, and keeps recent conversations in this browser.
 */
export function Coach({ locale, userKey }: { locale: Locale; userKey: string }) {
  const s = say(locale);
  const path = usePathname() ?? "/";
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed");
  const [entering, setEntering] = useState(false);
  const open = phase === "open";
  const [wide, setWide] = useState(false);
  const [view, setView] = useState<"chat" | "history" | "settings">("chat");
  const [state, setState] = useState<State | null>(null);
  const [brief, setBrief] = useState<Brief[] | null>(null);
  const [conv, setConv] = useState<Conversation>(blank);
  const [all, setAll] = useState<Conversation[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [memory, setMemory] = useState("");
  const [savedMemory, setSavedMemory] = useState(false);
  const [where, setWhere] = useState("");
  const [away, setAway] = useState(false);
  const [tail, setTail] = useState(0);
  const [copied, setCopied] = useState<number | null>(null);
  const [canDictate, setCanDictate] = useState(false);
  const [listening, setListening] = useState(false);
  const [cramped, setCramped] = useState<Set<number>>(new Set());
  const abort = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const rec = useRef<Recognition | null>(null);
  const pin = useRef<number | null>(null);
  const refocus = useRef(false);
  const storeKey = `trackr.ask.${userKey}`;

  const show = useCallback(() => { setPhase("open"); setEntering(true); }, []);
  const hide = useCallback(() => { refocus.current = true; rec.current?.stop(); setPhase((p) => (p === "open" ? "closing" : p)); }, []);

  // Conversations stay in this browser only.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storeKey);
      const list = raw ? (JSON.parse(raw) as Conversation[]) : [];
      setAll(list);
      const last = sessionStorage.getItem(`${storeKey}.current`);
      const hit = list.find((c) => c.id === last);
      if (hit) setConv(hit);
      if (sessionStorage.getItem(`${storeKey}.open`) === "1") setPhase("open");
      if (localStorage.getItem(`${storeKey}.wide`) === "1") setWide(true);
    } catch { /* storage can be unavailable */ }
    setCanDictate(!!recognitionCtor());
  }, [storeKey]);
  const persist = useCallback((c: Conversation) => {
    if (!c.turns.length) return;
    setAll((prev) => {
      const next = [c, ...prev.filter((x) => x.id !== c.id)].slice(0, 25);
      try { localStorage.setItem(storeKey, JSON.stringify(next)); sessionStorage.setItem(`${storeKey}.current`, c.id); } catch { /* full or blocked */ }
      return next;
    });
  }, [storeKey]);

  useEffect(() => {
    try { sessionStorage.setItem(`${storeKey}.open`, open ? "1" : "0"); } catch { /* ignore */ }
    if (open && !state) {
      fetch("/api/ai/state").then((r) => r.json()).then((x: State) => { setState(x); setMemory(x.memory ?? ""); }).catch(() => setState({ configured: false, enabled: false, masked: true, canAdmin: false, memory: "" }));
    }
    if (open) setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 60);
  }, [open, state, storeKey]);

  // The opening sequence runs once; after it, new messages only fade in.
  useEffect(() => {
    if (!entering) return;
    const t = setTimeout(() => setEntering(false), 700);
    return () => clearTimeout(t);
  }, [entering]);

  // Closing waits for the panel to shrink into the button. The timer covers a missed animationend.
  useEffect(() => {
    if (phase !== "closing") return;
    const t = setTimeout(() => setPhase("closed"), 320);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase === "closed" && refocus.current) { refocus.current = false; fabRef.current?.focus({ preventScroll: true }); }
  }, [phase]);

  // The page the panel is on, from its heading.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => setWhere((document.querySelector("main h1") ?? document.querySelector("h1"))?.textContent?.trim().slice(0, 60) ?? ""), 80);
    return () => clearTimeout(t);
  }, [open, path]);

  // A fresh brief for each page, while the conversation is empty.
  useEffect(() => {
    if (!open || conv.turns.length) return;
    setBrief(null);
    const ctl = new AbortController();
    fetch(`/api/ai/brief?path=${encodeURIComponent(path)}`, { signal: ctl.signal }).then((r) => r.json()).then((x: { items: Brief[] }) => setBrief(x.items)).catch(() => undefined);
    return () => ctl.abort();
  }, [open, path, conv.turns.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") { e.preventDefault(); if (open) hide(); else if (phase === "closed") show(); }
      else if (e.key === "Escape" && open) hide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, phase, hide, show]);

  // A new question moves to the top of the panel and its answer is read from the start, instead of
  // following the end of the text as it streams.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || pin.current == null) return;
    const el = log.querySelector<HTMLElement>(`[data-turn="${pin.current}"]`);
    pin.current = null;
    if (!el) return;
    setTail(Math.max(0, log.clientHeight - el.offsetHeight - 44));
    requestAnimationFrame(() => log.scrollTo({ top: el.offsetTop - 14, behavior: "smooth" }));
  }, [conv.turns.length]);

  // Answers whose table is wider than the panel get a button that widens the panel.
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log || busy) return;
    const next = new Set<number>();
    log.querySelectorAll<HTMLElement>("[data-turn]").forEach((el) => {
      if ([...el.querySelectorAll<HTMLElement>(".md-table")].some((t) => t.scrollWidth > t.clientWidth + 2)) next.add(Number(el.dataset.turn));
    });
    setCramped((prev) => (prev.size === next.size && [...next].every((x) => prev.has(x)) ? prev : next));
  }, [conv.turns, busy, wide, view]);

  const toBottom = (smooth = false) => requestAnimationFrame(() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: smooth ? "smooth" : "auto" }));
  const onScroll = () => {
    const log = logRef.current;
    if (log) setAway(log.scrollHeight - log.scrollTop - log.clientHeight > 160);
  };

  const send = async (q: string, base: Turn[] = conv.turns) => {
    const question = q.trim();
    if (!question || busy) return;
    rec.current?.stop();
    const turns: Turn[] = [...base, { role: "user", content: question, at: Date.now() }, { role: "assistant", content: "", steps: [] }];
    let c: Conversation = { ...conv, title: conv.title || question.slice(0, 70), updatedAt: Date.now(), turns };
    pin.current = base.length;
    setConv(c);
    setText("");
    setBusy(true);
    setView("chat");
    const ctl = new AbortController();
    abort.current = ctl;
    const update = (f: (t: Turn) => Turn) => {
      c = { ...c, turns: [...c.turns.slice(0, -1), f(c.turns.at(-1)!)] };
      setConv(c);
    };
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" },
        body: JSON.stringify({ page: path, messages: turns.slice(0, -1).filter((t) => !t.error && t.content).map(({ role, content }) => ({ role, content: role === "assistant" ? splitFollowUps(content).body : content })) }),
      });
      if (!res.ok || !res.body) {
        const b = (await res.json().catch(() => ({}))) as { error?: string };
        update((t) => ({ ...t, error: b.error ?? "failed" }));
      } else {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const line = buf.slice(0, i).replace(/^data:\s*/, "");
            buf = buf.slice(i + 2);
            let e: { type: string; text?: string; tool?: string; tools?: string[]; error?: string };
            try { e = JSON.parse(line); } catch { continue; }
            if (e.type === "delta") update((t) => ({ ...t, content: t.content + (e.text ?? "") }));
            if (e.type === "status" && e.tool) update((t) => (t.steps?.at(-1) === e.tool ? t : { ...t, steps: [...(t.steps ?? []), e.tool!] }));
            if (e.type === "done") update((t) => ({ ...t, tools: e.tools, at: Date.now() }));
            if (e.type === "error") update((t) => ({ ...t, error: e.error ?? "failed" }));
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") update((t) => ({ ...t, error: "failed" }));
    } finally {
      setBusy(false);
      abort.current = null;
      persist(c);
    }
  };

  const retry = () => {
    const at = conv.turns.findLastIndex((t) => t.role === "user");
    if (at >= 0) void send(conv.turns[at]!.content, conv.turns.slice(0, at));
  };

  const dictate = () => {
    if (listening) { rec.current?.stop(); return; }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = locale === "ro" ? "ro-RO" : "en-GB";
    r.interimResults = true;
    r.continuous = false;
    const before = text.trim();
    r.onresult = (e) => { let t = ""; for (const res of Array.from(e.results)) t += res[0]?.transcript ?? ""; setText(before ? `${before} ${t}` : t); };
    r.onend = () => { setListening(false); inputRef.current?.focus(); };
    r.onerror = () => setListening(false);
    rec.current = r;
    try { r.start(); setListening(true); } catch { setListening(false); }
  };

  const copy = (i: number, body: string) => {
    void navigator.clipboard?.writeText(body).then(() => { setCopied(i); setTimeout(() => setCopied((x) => (x === i ? null : x)), 1600); });
  };

  const ERR: Record<string, string> = {
    off: s("Ask Trackr is switched off for this organization.", "Întreabă Trackr este oprit pentru această organizație."),
    not_configured: s("AI is not set up on this server.", "AI-ul nu este configurat pe acest server."),
    rate: s("Too many questions in the last hour. Try again later.", "Prea multe întrebări în ultima oră. Încearcă mai târziu."),
    bad_key: s("The API key was refused. Check ANTHROPIC_API_KEY in .env.", "Cheia API a fost refuzată. Verifică ANTHROPIC_API_KEY în .env."),
    no_credit: s("The Anthropic account has no credit left.", "Contul Anthropic nu mai are credit."),
    busy: s("The AI service is busy. Try again in a moment.", "Serviciul AI este ocupat. Încearcă din nou peste puțin timp."),
    too_long: s("That question needed too many steps. Try a narrower one.", "Întrebarea a cerut prea mulți pași. Încearcă una mai precisă."),
    failed: s("The AI service did not answer. Try again in a moment.", "Serviciul AI nu a răspuns. Încearcă din nou peste puțin timp."),
    bad_request: s("Write a question first.", "Scrie întâi o întrebare."),
  };

  const ready = state?.configured && state.enabled;
  const last = conv.turns.at(-1);
  const follow = last?.role === "assistant" && !busy && !last.error ? splitFollowUps(last.content).followUps : [];
  const toolName = (x: string) => (locale === "ro" ? TOOL.ro : TOOL.en)[x as keyof typeof TOOL.en] ?? x;
  const clock = (ms?: number) => (ms ? new Date(ms).toLocaleTimeString(locale === "ro" ? "ro-RO" : "en-GB", { hour: "2-digit", minute: "2-digit" }) : "");
  const hour = new Date().getHours();
  const greeting = hour < 12 ? s("Good morning", "Bună dimineața") : hour < 18 ? s("Good afternoon", "Bună ziua") : s("Good evening", "Bună seara");

  const startNew = () => { abort.current?.abort(); setConv(blank()); setTail(0); setView("chat"); setTimeout(() => inputRef.current?.focus(), 30); };
  const removeConv = (id: string) => {
    const next = all.filter((x) => x.id !== id);
    setAll(next);
    try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* ignore */ }
    if (conv.id === id) setConv(blank());
  };
  const saveMemory = async () => {
    const r = await fetch("/api/ai/state", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ memory }) });
    if (r.ok) { setSavedMemory(true); setTimeout(() => setSavedMemory(false), 2000); setState((x) => (x ? { ...x, memory } : x)); }
  };
  const tool = (label: string, icon: ReactNode, onClick: () => void, extra = "") => (
    <button type="button" className={`icon-btn${extra}`} onClick={onClick} title={label} aria-label={label}><Icon d={icon} /></button>
  );

  return (
    <>
      {phase === "closed" && (
        <button ref={fabRef} type="button" className="coach-fab" onClick={show} aria-label={s("Ask Trackr (Ctrl+J)", "Întreabă Trackr (Ctrl+J)")} title={s("Ask Trackr  Ctrl+J", "Întreabă Trackr  Ctrl+J")}>
          {MARK}
        </button>
      )}
      {phase !== "closed" && (
        <section ref={panelRef} className={`coach${wide ? " wide" : ""}${entering ? " entering" : ""}`} data-phase={phase} role="dialog" aria-label={s("Ask Trackr", "Întreabă Trackr")}
          onAnimationEnd={(e) => { if (e.target === panelRef.current && phase === "closing") setPhase("closed"); }}>
          <header className="coach-head">
            <span className={`coach-mark${busy ? " busy" : ""}`}>{MARK}</span>
            <div className="coach-title">
              <b>{s("Ask Trackr", "Întreabă Trackr")}</b>
              <span className="muted small">{view === "history" ? s("Recent conversations", "Conversații recente") : view === "settings" ? s("What it knows and sends", "Ce știe și ce trimite") : where ? s(`On ${where}`, `Pe pagina ${where}`) : s("Answers from your figures", "Răspunsuri din cifrele tale")}</span>
            </div>
            <div className="coach-tools">
              {tool(s("New conversation", "Conversație nouă"), I.plus, startNew)}
              {tool(s("Recent conversations", "Conversații recente"), I.history, () => setView(view === "history" ? "chat" : "history"), view === "history" ? " on" : "")}
              {tool(s("Memory and privacy", "Memorie și confidențialitate"), I.shield, () => setView(view === "settings" ? "chat" : "settings"), view === "settings" ? " on" : "")}
              {tool(wide ? s("Smaller", "Mai mic") : s("Larger", "Mai mare"), wide ? I.shrink : I.grow, () => { setWide(!wide); try { localStorage.setItem(`${storeKey}.wide`, wide ? "0" : "1"); } catch { /* ignore */ } }, " coach-widen")}
              {tool(s("Close (Esc)", "Închide (Esc)"), I.close, hide)}
            </div>
          </header>

          {view === "history" && (
            <div className="coach-body">
              {all.length === 0 ? <p className="muted small">{s("No conversations yet. They are kept in this browser only.", "Nicio conversație încă. Se păstrează doar în acest browser.")}</p> : (
                <ul className="coach-history">
                  {all.map((c) => (
                    <li key={c.id} className={c.id === conv.id ? "on" : undefined}>
                      <button type="button" className="coach-history-open" onClick={() => { setConv(c); setTail(0); setView("chat"); toBottom(); try { sessionStorage.setItem(`${storeKey}.current`, c.id); } catch { /* ignore */ } }}>
                        <span>{c.title || s("Conversation", "Conversație")}</span>
                        <span className="muted small">{new Date(c.updatedAt).toLocaleString(locale === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                      </button>
                      {tool(s("Delete conversation", "Șterge conversația"), I.bin, () => removeConv(c.id))}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {view === "settings" && (
            <div className="coach-body">
              <h3 className="sub-h">{s("Keep in mind", "De ținut minte")}</h3>
              <p className="muted small" style={{ marginTop: 0 }}>{s("Notes Ask Trackr uses in every answer to you, for example \"I report to the bank every quarter\" or \"Floreasca is for sale\". Only you see them.", "Note pe care Întreabă Trackr le folosește în fiecare răspuns pentru tine, de exemplu „Raportez băncii trimestrial” sau „Floreasca este de vânzare”. Doar tu le vezi.")}</p>
              <textarea value={memory} onChange={(e) => setMemory(e.target.value)} rows={5} maxLength={2000} style={{ width: "100%" }} aria-label={s("Notes for Ask Trackr", "Note pentru Întreabă Trackr")} />
              <div className="bar" style={{ marginTop: 6 }}>
                <button type="button" className="btn sm primary" onClick={saveMemory}>{s("Save notes", "Salvează notele")}</button>
                {memory && <button type="button" className="btn sm" onClick={() => setMemory("")}>{s("Clear", "Golește")}</button>}
                {savedMemory && <span className="muted small">{s("Saved.", "Salvat.")}</span>}
              </div>
              <h3 className="sub-h" style={{ marginTop: 16 }}>{s("Privacy", "Confidențialitate")}</h3>
              <ul className="small coach-list">
                <li>{s("Answers are written by Claude, Anthropic's AI. It reads only figures Trackr calculated; it cannot change anything.", "Răspunsurile sunt scrise de Claude, AI-ul Anthropic. Citește doar cifre calculate de Trackr; nu poate schimba nimic.")}</li>
                <li>{state?.masked ? s("Tenant names are replaced by codes before anything is sent; you see the real names.", "Numele chiriașilor sunt înlocuite cu coduri înainte de trimitere; tu vezi numele reale.") : s("Tenant names are sent. An owner can hide them.", "Numele chiriașilor se trimit. Un proprietar le poate ascunde.")}</li>
                <li>{s("Contact details are never sent. Conversations stay in this browser.", "Datele de contact nu se trimit niciodată. Conversațiile rămân în acest browser.")}</li>
                {canDictate && <li>{s("Dictation uses your browser's speech service, which may send the audio to its maker.", "Dictarea folosește serviciul de voce al browserului, care poate trimite sunetul producătorului său.")}</li>}
              </ul>
              {state?.canAdmin && <Link className="link small" href="/analysis/ask" onClick={hide}>{s("Switch on or off for the organization", "Pornește sau oprește pentru organizație")}</Link>}
            </div>
          )}

          {view === "chat" && (
            <>
              <div className="coach-log">
                <div className="coach-body" ref={logRef} onScroll={onScroll} aria-live="polite">
                  {state && !ready && (
                    <div className="coach-off">
                      <p>{!state.configured ? s("Ask Trackr needs an API key on the server: add ANTHROPIC_API_KEY to .env and restart.", "Întreabă Trackr are nevoie de o cheie API pe server: adaugă ANTHROPIC_API_KEY în .env și repornește.") : s("Ask Trackr is off for this organization.", "Întreabă Trackr este oprit pentru această organizație.")}</p>
                      {state.configured && state.canAdmin && <Link className="btn sm primary" href="/analysis/ask" onClick={hide}>{s("Switch it on", "Pornește-l")}</Link>}
                      {state.configured && !state.canAdmin && <p className="muted small">{s("An owner or asset manager can switch it on.", "Un proprietar sau administrator de active îl poate porni.")}</p>}
                    </div>
                  )}
                  {conv.turns.length === 0 && (
                    <div className="coach-start">
                      <div className="coach-hello">
                        <h2>{greeting}</h2>
                        <p className="muted">{s("I answer from the figures Trackr calculates and link to where they are. I can read, not change.", "Răspund din cifrele calculate de Trackr și îți arăt unde se află. Pot citi, nu modifica.")}</p>
                      </div>
                      {ready && brief === null && (
                        <div className="coach-brief loading" aria-hidden>
                          <span className="coach-label">{s("Worth knowing", "De știut")}</span>
                          <span className="skel" style={{ width: "78%" }} /><span className="skel" style={{ width: "92%" }} /><span className="skel" style={{ width: "64%" }} />
                        </div>
                      )}
                      {brief && brief.length > 0 && (
                        <div className="coach-brief">
                          <span className="coach-label">{s("Worth knowing", "De știut")}</span>
                          <ul>
                            {brief.map((b, i) => (
                              <li key={i} className={b.tone ? `tone-${b.tone}` : undefined} style={{ "--i": i } as CSSProperties}>
                                {b.href ? <Link href={b.href} className="link-quiet">{b.text}</Link> : b.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {ready && (
                        <div className="coach-starters">
                          <span className="coach-label">{where ? s("Ask about this page", "Întreabă despre această pagină") : s("Start with", "Începe cu")}</span>
                          {suggestions(path, locale).map((q, i) => (
                            <button key={q} type="button" className="coach-starter" style={{ "--i": i } as CSSProperties} onClick={() => send(q)}>
                              <span>{q}</span><Icon d={I.arrow} size={14} />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {conv.turns.map((t, i) => {
                    if (t.role === "user") return (
                      <div key={i} data-turn={i} className="coach-msg user">
                        <div className="bubble">{t.content}</div>
                        {t.at && <span className="coach-time">{clock(t.at)}</span>}
                      </div>
                    );
                    const { body } = splitFollowUps(t.content);
                    const isLast = i === conv.turns.length - 1;
                    const streaming = busy && isLast;
                    const steps = t.steps ?? [];
                    return (
                      <div key={i} data-turn={i} className="coach-msg assistant" style={isLast && tail ? { minHeight: tail } : undefined}>
                        {streaming && (steps.length > 0 || !body) && (
                          <ul className="coach-steps" aria-label={s("Working", "Lucrez")}>
                            {steps.length === 0 && <li><span className="coach-spin" aria-hidden /><span className="coach-shimmer">{s("Thinking", "Mă gândesc")}</span></li>}
                            {steps.map((x, k) => {
                              const doing = k === steps.length - 1 && !body;
                              return (
                                <li key={k} className={doing ? "doing" : "done"}>
                                  {doing ? <span className="coach-spin" aria-hidden /> : <span className="coach-tick"><Icon d={I.check} size={13} /></span>}
                                  <span className={doing ? "coach-shimmer" : undefined}>{doing ? s(`Reading ${toolName(x)}`, `Citesc ${toolName(x)}`) : s(`Read ${toolName(x)}`, `Am citit ${toolName(x)}`)}</span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                        {body && <CoachMarkdown text={body} onNavigate={() => { if (window.innerWidth < 640) hide(); }} />}
                        {t.error && (
                          <div className="coach-error" role="alert">
                            <span>{ERR[t.error] ?? ERR.failed}</span>
                            {isLast && t.error !== "off" && t.error !== "not_configured" && <button type="button" className="btn sm" onClick={retry}><Icon d={I.retry} size={14} />{s("Try again", "Încearcă din nou")}</button>}
                          </div>
                        )}
                        {!streaming && cramped.has(i) && !wide && (
                          <button type="button" className="coach-widen-hint coach-widen" onClick={() => { setWide(true); try { localStorage.setItem(`${storeKey}.wide`, "1"); } catch { /* ignore */ } }}>
                            <Icon d={I.grow} size={13} />{s("Widen the panel to see the whole table", "Lărgește panoul ca să vezi tot tabelul")}
                          </button>
                        )}
                        {!streaming && !t.error && body && (
                          <div className="coach-meta">
                            {t.tools && t.tools.length > 0 ? (
                              <span className="coach-src small">
                                <span className="muted">{s("Figures from", "Cifre din")}</span>
                                {[...new Set(t.tools)].filter((x) => x !== "find").map((x) => {
                                  const href = TOOL_PAGE[x];
                                  return href ? <Link key={x} href={href} className="src-chip">{toolName(x)}</Link> : <span key={x} className="src-chip">{toolName(x)}</span>;
                                })}
                              </span>
                            ) : <span />}
                            <span className="coach-acts">
                              <button type="button" className="icon-btn" onClick={() => copy(i, body)} title={copied === i ? s("Copied", "Copiat") : s("Copy answer", "Copiază răspunsul")} aria-label={s("Copy answer", "Copiază răspunsul")}><Icon d={copied === i ? I.check : I.copy} size={14} /></button>
                              {isLast && <button type="button" className="icon-btn" onClick={retry} title={s("Answer again", "Răspunde din nou")} aria-label={s("Answer again", "Răspunde din nou")}><Icon d={I.retry} size={14} /></button>}
                            </span>
                          </div>
                        )}
                        {isLast && follow.length > 0 && (
                          <div className="coach-suggest">{follow.map((q, k) => <button key={q} type="button" className="ask-chip" style={{ "--i": k } as CSSProperties} onClick={() => send(q)}>{q}</button>)}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {away && <button type="button" className="coach-jump" onClick={() => toBottom(true)} aria-label={s("Go to the latest", "Mergi la ultimul mesaj")}><Icon d={I.down} size={15} /></button>}
              </div>
              <form className="coach-input" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
                <div className={`coach-field${listening ? " listening" : ""}`} onClick={() => inputRef.current?.focus()}>
                  <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={2000} disabled={!ready}
                    placeholder={listening ? s("Listening…", "Ascult…") : ready ? s("Ask about your portfolio", "Întreabă despre portofoliu") : s("Not available", "Indisponibil")} aria-label={s("Your question", "Întrebarea ta")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); }
                      else if (e.key === "ArrowUp" && !text) { const q = conv.turns.findLast((x) => x.role === "user"); if (q) { e.preventDefault(); setText(q.content); } }
                    }} />
                  <div className="coach-field-bar">
                    <span className="coach-hint">{s("Enter sends, Shift+Enter adds a line", "Enter trimite, Shift+Enter adaugă un rând")}</span>
                    <span className="coach-field-acts">
                      {canDictate && ready && !busy && (
                        <button type="button" className={`icon-btn${listening ? " on" : ""}`} onClick={(e) => { e.stopPropagation(); dictate(); }} title={listening ? s("Stop dictation", "Oprește dictarea") : s("Dictate", "Dictează")} aria-label={listening ? s("Stop dictation", "Oprește dictarea") : s("Dictate", "Dictează")} aria-pressed={listening}><Icon d={I.mic} /></button>
                      )}
                      {busy ? (
                        <button type="button" className="coach-send" onClick={() => abort.current?.abort()} aria-label={s("Stop", "Oprește")} title={s("Stop", "Oprește")}><Icon d={I.stop} /></button>
                      ) : (
                        <button type="submit" className="coach-send" disabled={!ready || !text.trim()} aria-label={s("Send", "Trimite")} title={s("Send", "Trimite")}><Icon d={I.up} /></button>
                      )}
                    </span>
                  </div>
                </div>
                <p className="coach-foot">{s("Answers can be wrong. The linked pages hold the exact figures.", "Răspunsurile pot greși. Paginile indicate au cifrele exacte.")}</p>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}
