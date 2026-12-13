"use client";

import type React from "react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./icons";

interface Item { kind: string; label: string; sub: string; href: string }

export interface SearchLabels {
  open: string;
  placeholder: string;
  empty: string;
  loading: string;
  hint: string;
  kinds: Record<string, string>;
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The label with the typed words marked; matching ignores accents (ș, ț, ă). */
function Marked({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  // Fold each character on its own so positions in the folded text map back to the original.
  const chars = [...text];
  const folded = chars.map((c) => fold(c));
  const flat = folded.join("");
  const owner: number[] = [];
  folded.forEach((f, i) => { for (let k = 0; k < f.length; k++) owner.push(i); });
  const on = new Array<boolean>(chars.length).fill(false);
  for (const w of words) {
    const at = flat.indexOf(w);
    if (at < 0) continue;
    for (let k = at; k < at + w.length; k++) on[owner[k]!] = true;
  }
  const out: React.ReactNode[] = [];
  let i = 0;
  while (i < chars.length) {
    let j = i;
    while (j < chars.length && on[j] === on[i]) j++;
    const piece = chars.slice(i, j).join("");
    out.push(on[i] ? <mark key={i}>{piece}</mark> : piece);
    i = j;
  }
  return <>{out}</>;
}

/** Ranks by where the words match: start of the name, a word start, anywhere in the name, then the second line. */
function score(item: Item, words: string[]): number {
  const label = fold(item.label), sub = fold(item.sub);
  let total = 0;
  for (const w of words) {
    if (label.startsWith(w)) total += 4;
    else if (label.includes(` ${w}`)) total += 3;
    else if (label.includes(w)) total += 2;
    else if (sub.includes(w)) total += 1;
    else return 0;
  }
  return total;
}

/**
 * Search everything from anywhere: Ctrl+K (Cmd+K on a Mac) or "/" opens it; type a few letters of a
 * property, tenant, loan, bank account or page; arrow keys and Enter go there.
 */
export function CommandSearch({ pages, labels }: { pages: { label: string; href: string }[]; labels: SearchLabels }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [mac, setMac] = useState(false);

  const open = () => {
    if (dialog.current?.open) return;
    setQ("");
    setAt(0);
    dialog.current?.showModal();
    input.current?.focus();
    // Fetched on every open, so a property added a minute ago is found.
    fetch("/api/search").then((r) => (r.ok ? r.json() : { items: [] })).then((d) => setItems(d.items)).catch(() => setItems([]));
  };

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const results = useMemo(() => {
    const all: Item[] = [...pages.map((p) => ({ kind: "page", label: p.label, sub: "", href: p.href })), ...(items ?? [])];
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (words.length === 0) return all.filter((i) => i.kind === "page" || i.kind === "property").slice(0, 14);
    return all.map((i) => ({ i, s: score(i, words) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || a.i.label.localeCompare(b.i.label)).slice(0, 14).map((x) => x.i);
  }, [q, items, pages]);

  const go = (item: Item | undefined) => {
    if (!item) return;
    dialog.current?.close();
    router.push(item.href);
  };

  return (
    <>
      <button type="button" className="search-open" onClick={open} aria-keyshortcuts="Control+K Meta+K /">
        <Icon name="search" />
        <span>{labels.open}</span>
        <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <dialog ref={dialog} className="search" aria-label={labels.open} onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
        <div className="search-box">
          <input
            ref={input} type="text" role="combobox" aria-expanded="true" aria-controls="search-results" aria-activedescendant={results[at] ? `sr-${at}` : undefined}
            aria-label={labels.open} placeholder={labels.placeholder} value={q} autoComplete="off" spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((n) => Math.min(n + 1, results.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); go(results[at]); }
            }}
          />
          <ul id="search-results" role="listbox" aria-label={labels.open}>
            {results.map((r, i) => (
              <li key={`${r.kind}-${r.href}-${r.label}`} id={`sr-${i}`} role="option" aria-selected={i === at} className={i === at ? "on" : undefined} onMouseEnter={() => setAt(i)} onClick={() => go(r)}>
                <span className="sr-kind">{labels.kinds[r.kind] ?? r.kind}</span>
                <span className="sr-label"><Marked text={r.label} words={fold(q).split(/\s+/).filter(Boolean)} /></span>
                {r.sub && <span className="sr-sub">{r.sub}</span>}
              </li>
            ))}
            {results.length === 0 && <li className="none" role="presentation">{items == null ? labels.loading : labels.empty}</li>}
          </ul>
          <p className="search-hint">{labels.hint}</p>
        </div>
      </dialog>
    </>
  );
}
