"use client";

import Link from "next/link";
import { Fragment, type ReactNode } from "react";

/**
 * The small part of markdown Ask Trackr writes: paragraphs, bullet and numbered lists, tables,
 * bold, italics, code and links. Built as React elements, never as HTML, and only links inside the
 * app are made clickable.
 */
export function CoachMarkdown({ text, onNavigate }: { text: string; onNavigate?: () => void }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1]!)) {
      const rows: string[][] = [];
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      const numeric = head.map((_, c) => rows.length > 0 && rows.every((r) => /^[-−+]?[\d.,\s]+(%|x|\s?[A-Z]{3}|m|k| pt)?$/.test(r[c] ?? "")));
      out.push(
        <div className="md-table" key={key++}>
          <table>
            <thead><tr>{head.map((h, c) => <th key={c} className={numeric[c] ? "num" : undefined}>{inline(h, onNavigate)}</th>)}</tr></thead>
            <tbody>{rows.map((r, ri) => <tr key={ri}>{head.map((_, c) => <td key={c} className={numeric[c] ? "num" : undefined}>{inline(r[c] ?? "", onNavigate)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*[-*•]\s+/, ""));
      out.push(<ul key={key++}>{items.map((t, j) => <li key={j}>{inline(t, onNavigate)}</li>)}</ul>);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*\d+[.)]\s+/, ""));
      out.push(<ol key={key++}>{items.map((t, j) => <li key={j}>{inline(t, onNavigate)}</li>)}</ol>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]!) && !/^\s*\|.*\|\s*$/.test(lines[i]!)) para.push(lines[i++]!.replace(/^#{1,6}\s+/, ""));
    out.push(<p key={key++}>{para.map((p, j) => <Fragment key={j}>{j > 0 && <br />}{inline(p, onNavigate)}</Fragment>)}</p>);
  }
  return <div className="md">{out}</div>;
}

const TOKEN = /(\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;

function inline(text: string, onNavigate?: () => void): ReactNode[] {
  return text.split(TOKEN).filter((s) => s !== "").map((part, i) => {
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const href = link[2]!;
      // Only pages inside Trackr: no outside links, no scripts.
      if (/^\/(?!\/)[\w\-./?=&#%]*$/.test(href)) return <Link key={i} href={href} className="link" onClick={onNavigate}>{link[1]}</Link>;
      return <Fragment key={i}>{link[1]}</Fragment>;
    }
    if (part.startsWith("**") && part.endsWith("**")) return <b key={i}>{part.slice(2, -2)}</b>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    if ((part.startsWith("*") && part.endsWith("*")) || (part.startsWith("_") && part.endsWith("_"))) return <i key={i}>{part.slice(1, -1)}</i>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}

/** Splits the answer from the follow-up questions the model adds after <<follow-ups>>. */
export function splitFollowUps(text: string): { body: string; followUps: string[] } {
  const i = text.indexOf("<<follow-ups>>");
  if (i < 0) {
    // While streaming, hide a marker that has only started to arrive.
    const partial = text.search(/<<f?o?l?l?o?w?-?u?p?s?>?>?$/);
    return { body: partial > 0 ? text.slice(0, partial) : text, followUps: [] };
  }
  const followUps = text.slice(i + 14).split("\n").map((l) => l.replace(/^\s*[-*•\d.)]+\s*/, "").trim()).filter((l) => l.length > 3).slice(0, 3);
  return { body: text.slice(0, i).trimEnd(), followUps };
}
