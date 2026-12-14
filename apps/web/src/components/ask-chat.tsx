"use client";

import { useRef, useState } from "react";

interface Turn { role: "user" | "assistant"; content: string; tools?: string[] }

/** The chat box. The conversation stays in this browser tab; nothing is kept on the server but an audit line. */
export function AskChat({ labels, examples }: {
  labels: { placeholder: string; send: string; thinking: string; clear: string; used: string; errors: Record<string, string> };
  examples: string[];
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const send = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    const next = [...turns, { role: "user" as const, content: question }];
    setTurns(next);
    setText("");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ai/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })) }) });
      const body = (await res.json().catch(() => ({}))) as { answer?: string; tools?: string[]; error?: string; detail?: string };
      if (!res.ok || !body.answer) setError(labels.errors[body.error ?? "failed"] ?? labels.errors.failed!);
      else setTurns([...next, { role: "assistant", content: body.answer, tools: body.tools }]);
    } catch {
      setError(labels.errors.failed!);
    } finally {
      setBusy(false);
      requestAnimationFrame(() => end.current?.scrollIntoView({ block: "end", behavior: "smooth" }));
    }
  };
  return (
    <div className="ask">
      {turns.length === 0 && (
        <div className="ask-examples">
          {examples.map((e) => <button key={e} type="button" className="btn sm" onClick={() => send(e)}>{e}</button>)}
        </div>
      )}
      <div className="ask-log" aria-live="polite">
        {turns.map((t, i) => (
          <div key={i} className={`ask-turn ${t.role}`}>
            <div className="ask-bubble">{t.content}</div>
            {t.tools && t.tools.length > 0 && <div className="muted small">{labels.used} {[...new Set(t.tools)].join(", ")}</div>}
          </div>
        ))}
        {busy && <div className="ask-turn assistant"><div className="ask-bubble muted">{labels.thinking}</div></div>}
        {error && <div className="notice err" role="alert">{error}</div>}
        <div ref={end} />
      </div>
      <form className="ask-form" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={2000} placeholder={labels.placeholder} aria-label={labels.placeholder}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
        <div className="bar">
          <button className="btn primary" type="submit" disabled={busy || !text.trim()}>{labels.send}</button>
          {turns.length > 0 && <button className="btn" type="button" onClick={() => { setTurns([]); setError(null); }}>{labels.clear}</button>}
        </div>
      </form>
    </div>
  );
}
