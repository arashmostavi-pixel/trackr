"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { CoachMarkdown, splitFollowUps } from "./coach-markdown";

type Locale = "en" | "ro";
interface Turn { role: "user" | "assistant"; content: string; tools?: string[]; error?: string }
interface Conversation { id: string; title: string; updatedAt: number; turns: Turn[] }
interface State { configured: boolean; enabled: boolean; masked: boolean; canAdmin: boolean; memory: string }
interface Brief { text: string; href: string | null; tone: "bad" | "warn" | "good" | null }

const say = (l: Locale) => (en: string, ro: string) => (l === "ro" ? ro : en);

const TOOL = {
  en: { portfolio_summary: "portfolio figures", property_detail: "the property", monthly_pnl: "income and costs", find: "names", tenants: "tenants", tenant_detail: "the tenant", arrears: "late rent", lease_events: "lease ends", vacant_units: "empty units", insights: "insights", risk_overview: "risks", loans: "loans", scenario: "the scenario", risk_factors: "risk factors", liquidity: "the cash forecast", performance: "returns", optimisation: "optimisation", data_checks: "data checks", efactura: "e-Factura" },
  ro: { portfolio_summary: "cifrele portofoliului", property_detail: "proprietatea", monthly_pnl: "veniturile și costurile", find: "numele", tenants: "chiriașii", tenant_detail: "chiriașul", arrears: "restanțele", lease_events: "expirările", vacant_units: "spațiile libere", insights: "recomandările", risk_overview: "riscurile", loans: "creditele", scenario: "scenariul", risk_factors: "factorii de risc", liquidity: "prognoza de numerar", performance: "randamentele", optimisation: "optimizarea", data_checks: "verificarea datelor", efactura: "e-Factura" },
} as const;
/** Where each tool's figures live in the app, so a source can be checked in one click. */
const TOOL_PAGE: Record<string, string> = {
  portfolio_summary: "/", monthly_pnl: "/analysis/attribution", tenants: "/tenants", arrears: "/collections", lease_events: "/risk",
  vacant_units: "/properties", insights: "/insights", risk_overview: "/risk", loans: "/debt", scenario: "/analysis/stress",
  risk_factors: "/analysis/factors", liquidity: "/analysis/liquidity", performance: "/analysis/attribution", optimisation: "/analysis/optimize", data_checks: "/reports", efactura: "/efactura",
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

/**
 * Ask Trackr, in the corner of every page: a button that opens a panel, the way WHOOP's coach
 * opens from its icon. The panel knows the page, offers questions for it, streams answers that
 * link into the app, and keeps recent conversations in this browser.
 */
export function Coach({ locale, userKey }: { locale: Locale; userKey: string }) {
  const s = say(locale);
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [view, setView] = useState<"chat" | "history" | "settings">("chat");
  const [state, setState] = useState<State | null>(null);
  const [brief, setBrief] = useState<Brief[] | null>(null);
  const [conv, setConv] = useState<Conversation>(() => ({ id: newId(), title: "", updatedAt: Date.now(), turns: [] }));
  const [all, setAll] = useState<Conversation[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [memory, setMemory] = useState("");
  const [savedMemory, setSavedMemory] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const storeKey = `trackr.ask.${userKey}`;

  // Conversations stay in this browser only.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storeKey);
      const list = raw ? (JSON.parse(raw) as Conversation[]) : [];
      setAll(list);
      const last = sessionStorage.getItem(`${storeKey}.current`);
      const hit = list.find((c) => c.id === last);
      if (hit) setConv(hit);
      if (sessionStorage.getItem(`${storeKey}.open`) === "1") setOpen(true);
      if (localStorage.getItem(`${storeKey}.wide`) === "1") setWide(true);
    } catch { /* storage can be unavailable */ }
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
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open, state, storeKey]);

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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === "Escape" && open) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const scroll = () => requestAnimationFrame(() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight }));

  const send = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    const turns: Turn[] = [...conv.turns, { role: "user", content: question }, { role: "assistant", content: "" }];
    let c: Conversation = { ...conv, title: conv.title || question.slice(0, 70), updatedAt: Date.now(), turns };
    setConv(c);
    setText("");
    setBusy(true);
    setStatus(null);
    setView("chat");
    scroll();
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
            if (e.type === "delta") { update((t) => ({ ...t, content: t.content + (e.text ?? "") })); setStatus(null); scroll(); }
            if (e.type === "status") setStatus(e.tool ?? null);
            if (e.type === "done") update((t) => ({ ...t, tools: e.tools }));
            if (e.type === "error") update((t) => ({ ...t, error: e.error ?? "failed" }));
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") update((t) => ({ ...t, error: "failed" }));
    } finally {
      setBusy(false);
      setStatus(null);
      abort.current = null;
      persist(c);
      scroll();
    }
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

  const removeConv = (id: string) => {
    const next = all.filter((x) => x.id !== id);
    setAll(next);
    try { localStorage.setItem(storeKey, JSON.stringify(next)); } catch { /* ignore */ }
    if (conv.id === id) setConv({ id: newId(), title: "", updatedAt: Date.now(), turns: [] });
  };

  const saveMemory = async () => {
    const r = await fetch("/api/ai/state", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ memory }) });
    if (r.ok) { setSavedMemory(true); setTimeout(() => setSavedMemory(false), 2000); setState((x) => (x ? { ...x, memory } : x)); }
  };

  return (
    <>
      {!open && (
        <button type="button" className="coach-fab" onClick={() => setOpen(true)} aria-label={s("Ask Trackr (Ctrl+J)", "Întreabă Trackr (Ctrl+J)")} title={s("Ask Trackr  Ctrl+J", "Întreabă Trackr  Ctrl+J")}>
          {MARK}
        </button>
      )}
      {open && (
        <section className={`coach${wide ? " wide" : ""}`} role="dialog" aria-label={s("Ask Trackr", "Întreabă Trackr")}>
          <header className="coach-head">
            <span className="coach-mark">{MARK}</span>
            <div className="coach-title">
              <b>{s("Ask Trackr", "Întreabă Trackr")}</b>
              <span className="muted small">{view === "history" ? s("Recent conversations", "Conversații recente") : view === "settings" ? s("What it knows and sends", "Ce știe și ce trimite") : s("Answers from your figures", "Răspunsuri din cifrele tale")}</span>
            </div>
            <div className="coach-tools">
              <button type="button" className="icon-btn" onClick={() => { abort.current?.abort(); setConv({ id: newId(), title: "", updatedAt: Date.now(), turns: [] }); setView("chat"); setTimeout(() => inputRef.current?.focus(), 30); }} title={s("New conversation", "Conversație nouă")} aria-label={s("New conversation", "Conversație nouă")}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
              </button>
              <button type="button" className={`icon-btn${view === "history" ? " on" : ""}`} onClick={() => setView(view === "history" ? "chat" : "history")} title={s("Recent conversations", "Conversații recente")} aria-label={s("Recent conversations", "Conversații recente")}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2" /></svg>
              </button>
              <button type="button" className={`icon-btn${view === "settings" ? " on" : ""}`} onClick={() => setView(view === "settings" ? "chat" : "settings")} title={s("Memory and privacy", "Memorie și confidențialitate")} aria-label={s("Memory and privacy", "Memorie și confidențialitate")}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" /></svg>
              </button>
              <button type="button" className="icon-btn coach-widen" onClick={() => { setWide(!wide); try { localStorage.setItem(`${storeKey}.wide`, wide ? "0" : "1"); } catch { /* ignore */ } }} title={wide ? s("Smaller", "Mai mic") : s("Larger", "Mai mare")} aria-label={wide ? s("Smaller", "Mai mic") : s("Larger", "Mai mare")}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>{wide ? <path d="M9 4v5H4M15 20v-5h5M4 4l5 5M20 20l-5-5" /> : <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />}</svg>
              </button>
              <button type="button" className="icon-btn" onClick={() => setOpen(false)} title={s("Close (Esc)", "Închide (Esc)")} aria-label={s("Close", "Închide")}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
          </header>

          {view === "history" && (
            <div className="coach-body">
              {all.length === 0 ? <p className="muted small">{s("No conversations yet. They are kept in this browser only.", "Nicio conversație încă. Se păstrează doar în acest browser.")}</p> : (
                <ul className="coach-history">
                  {all.map((c) => (
                    <li key={c.id} className={c.id === conv.id ? "on" : undefined}>
                      <button type="button" className="coach-history-open" onClick={() => { setConv(c); setView("chat"); try { sessionStorage.setItem(`${storeKey}.current`, c.id); } catch { /* ignore */ } }}>
                        <span>{c.title || s("Conversation", "Conversație")}</span>
                        <span className="muted small">{new Date(c.updatedAt).toLocaleString(locale === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                      </button>
                      <button type="button" className="icon-btn" onClick={() => removeConv(c.id)} aria-label={s("Delete conversation", "Șterge conversația")} title={s("Delete", "Șterge")}>
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                      </button>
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
              </ul>
              {state?.canAdmin && <Link className="link small" href="/analysis/ask" onClick={() => setOpen(false)}>{s("Switch on or off for the organization", "Pornește sau oprește pentru organizație")}</Link>}
            </div>
          )}

          {view === "chat" && (
            <>
              <div className="coach-body" ref={logRef} aria-live="polite">
                {state && !ready && (
                  <div className="coach-off">
                    <p>{!state.configured ? s("Ask Trackr needs an API key on the server: add ANTHROPIC_API_KEY to .env and restart.", "Întreabă Trackr are nevoie de o cheie API pe server: adaugă ANTHROPIC_API_KEY în .env și repornește.") : s("Ask Trackr is off for this organization.", "Întreabă Trackr este oprit pentru această organizație.")}</p>
                    {state.configured && state.canAdmin && <Link className="btn sm primary" href="/analysis/ask" onClick={() => setOpen(false)}>{s("Switch it on", "Pornește-l")}</Link>}
                    {state.configured && !state.canAdmin && <p className="muted small">{s("An owner or asset manager can switch it on.", "Un proprietar sau administrator de active îl poate porni.")}</p>}
                  </div>
                )}
                {conv.turns.length === 0 && (
                  <div className="coach-start">
                    {brief && brief.length > 0 && (
                      <div className="coach-brief">
                        <span className="muted small">{s("Worth knowing", "De știut")}</span>
                        <ul>
                          {brief.map((b, i) => (
                            <li key={i} className={b.tone ? `tone-${b.tone}` : undefined}>
                              {b.href ? <Link href={b.href} className="link-quiet">{b.text}</Link> : b.text}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {ready && (
                      <div className="coach-suggest">
                        {suggestions(path, locale).map((q) => <button key={q} type="button" className="ask-chip" onClick={() => send(q)}>{q}</button>)}
                      </div>
                    )}
                  </div>
                )}
                {conv.turns.map((t, i) => {
                  if (t.role === "user") return <div key={i} className="coach-msg user"><div className="bubble">{t.content}</div></div>;
                  const { body } = splitFollowUps(t.content);
                  const streaming = busy && i === conv.turns.length - 1;
                  return (
                    <div key={i} className="coach-msg assistant">
                      {body && <CoachMarkdown text={body} />}
                      {streaming && !body && <div className="coach-status"><span className="dots" aria-hidden><i /><i /><i /></span>{status ? s(`Reading ${TOOL.en[status as keyof typeof TOOL.en] ?? status}…`, `Citesc ${TOOL.ro[status as keyof typeof TOOL.ro] ?? status}…`) : s("Thinking…", "Mă gândesc…")}</div>}
                      {streaming && body && status && <div className="coach-status"><span className="dots" aria-hidden><i /><i /><i /></span>{s(`Reading ${TOOL.en[status as keyof typeof TOOL.en] ?? status}…`, `Citesc ${TOOL.ro[status as keyof typeof TOOL.ro] ?? status}…`)}</div>}
                      {t.error && <div className="notice err small" role="alert">{ERR[t.error] ?? ERR.failed}</div>}
                      {!streaming && !t.error && body && (
                        <div className="coach-meta">
                          {t.tools && t.tools.length > 0 && (
                            <span className="coach-src small">
                              <span className="muted">{s("Figures from", "Cifre din")}</span>
                              {[...new Set(t.tools)].filter((x) => x !== "find").map((x) => {
                                const label = (locale === "ro" ? TOOL.ro : TOOL.en)[x as keyof typeof TOOL.en] ?? x;
                                const href = TOOL_PAGE[x];
                                return href ? <a key={x} href={href} className="src-chip">{label}</a> : <span key={x} className="src-chip">{label}</span>;
                              })}
                            </span>
                          )}
                          <button type="button" className="link-btn small" onClick={() => navigator.clipboard?.writeText(body)}>{s("Copy", "Copiază")}</button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {follow.length > 0 && <div className="coach-suggest">{follow.map((q) => <button key={q} type="button" className="ask-chip" onClick={() => send(q)}>{q}</button>)}</div>}
              </div>
              <form className="coach-input" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
                <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={2000} disabled={!ready}
                  placeholder={ready ? s("Ask about your portfolio", "Întreabă despre portofoliu") : s("Not available", "Indisponibil")} aria-label={s("Your question", "Întrebarea ta")}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
                {busy ? (
                  <button type="button" className="btn sm" onClick={() => abort.current?.abort()}>{s("Stop", "Oprește")}</button>
                ) : (
                  <button type="submit" className="btn sm primary" disabled={!ready || !text.trim()} aria-label={s("Send", "Trimite")}>
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" /></svg>
                  </button>
                )}
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}
