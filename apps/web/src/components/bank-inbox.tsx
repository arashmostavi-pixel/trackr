"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { asideAction, assignAction, confirmAction, type Done, rejectAction, syncFeedAction, undoAction } from "@/app/(app)/bank/actions";
import type { InboxData, InboxItem } from "@/lib/bank";
import { type Locale, sayer } from "@/lib/i18n";

interface Props extends InboxData { locale: Locale; canWrite: boolean; showAccount: boolean; costLines: { key: string; label: string }[] }
interface Toast { text: string; undo: string[] | null; bad?: boolean }

/**
 * The reconciliation inbox. Sure matches come ticked, so the usual visit is one click. A decided
 * line leaves at once, and the last decision can be undone. On a row: Enter confirms, C opens the
 * other choices, X sets it aside, arrows move.
 */
export function BankInbox({ items, tenants, bills, properties, locale, canWrite, showAccount, costLines }: Props) {
  const say = sayer(locale);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [off, setOff] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [dir, setDir] = useState<"all" | "in" | "out">("all");
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, start] = useTransition();
  const root = useRef<HTMLDivElement>(null);
  // Fresh rows from the server replace what was hidden meanwhile.
  useEffect(() => { setGone(new Set()); }, [items]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.bad ? 7000 : 9000);
    return () => clearTimeout(t);
  }, [toast]);

  const shown = useMemo(() => items.filter((i) => !gone.has(i.id) && (dir === "all" || i.dir === dir)), [items, gone, dir]);
  const group = (g: InboxItem["group"]) => shown.filter((i) => i.group === g);
  const ready = group("ready"), look = group("look"), ask = group("ask"), other = group("other"), aside = group("aside");
  const picked = ready.filter((i) => !off.has(i.id));

  const run = useCallback((ids: string[], text: (n: number) => string, action: () => Promise<Done>, none: string, undoable = true) => {
    setGone((g) => new Set([...g, ...ids]));
    setOpenId(null);
    start(async () => {
      const r = await action().catch((): Done => ({ ids: [], error: "failed" }));
      const missed = ids.filter((i) => !r.ids.includes(i));
      if (missed.length) setGone((g) => new Set([...g].filter((x) => !missed.includes(x))));
      setToast(r.ids.length ? { text: text(r.ids.length), undo: undoable ? r.ids : null } : { text: r.error === "failed" ? sayer(locale)("That did not work. Nothing was changed.", "Nu a funcționat. Nimic nu s-a schimbat.") : none, undo: null, bad: true });
    });
  }, [locale]);

  const confirm = (list: InboxItem[]) => list.length && run(list.map((i) => i.id), (n) => (n === 1 ? say(`Matched to ${list[0]!.match?.title}.`, `Potrivit cu ${list[0]!.match?.title}.`) : say(`${n} matches confirmed.`, `${n} potriviri confirmate.`)), () => confirmAction(list.map((i) => i.id)), say("This was already matched, or what it paid has changed.", "Era deja potrivit sau ce plătea s-a schimbat."));
  const setAside = (i: InboxItem, always: boolean) => run([i.id], () => (always ? say(`${i.who} is always set aside from now on.`, `${i.who} se pune mereu deoparte de acum.`) : say("Set aside.", "Pus deoparte.")), () => asideAction(i.id, always), "");
  const undo = (ids: string[]) => { setToast(null); start(async () => { const r = await undoAction(ids); setToast({ text: r.error === "failed" ? say("Undo did not work.", "Anularea nu a funcționat.") : say("Undone.", "Anulat."), undo: null, bad: r.error === "failed" }); }); };

  const total = (list: InboxItem[], sign: 1 | -1) => {
    const by = new Map<string, number>();
    for (const i of list) if (Math.sign(i.amount) === sign) by.set(i.currency, (by.get(i.currency) ?? 0) + Math.abs(i.amount));
    return [...by].map(([c, v]) => new Intl.NumberFormat(locale === "ro" ? "ro-RO" : "en-GB", { style: "currency", currency: c, maximumFractionDigits: 0 }).format(v)).join(" + ");
  };
  const sumIn = total(picked, 1), sumOut = total(picked, -1);

  const onRowKey = (e: React.KeyboardEvent<HTMLLIElement>, i: InboxItem) => {
    if (e.target !== e.currentTarget || !canWrite && !e.key.startsWith("Arrow")) return;
    const rows = [...(root.current?.querySelectorAll<HTMLElement>("li[data-row]") ?? [])];
    const at = rows.indexOf(e.currentTarget);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); rows[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus(); }
    else if (e.key === "Enter" && i.match) { e.preventDefault(); (rows[at + 1] ?? rows[at - 1])?.focus(); confirm([i]); }
    else if (e.key.toLowerCase() === "c") { e.preventDefault(); setOpenId(openId === i.id ? null : i.id); }
    else if (e.key.toLowerCase() === "x" && i.group !== "aside") { e.preventDefault(); (rows[at + 1] ?? rows[at - 1])?.focus(); setAside(i, false); }
  };

  const row = (i: InboxItem) => {
    const open = openId === i.id;
    return (
      <li key={i.id} data-row={i.id} tabIndex={0} className={`bk-row${open ? " open" : ""}`} onKeyDown={(e) => onRowKey(e, i)}>
        <div className="bk-line">
          {i.group === "ready" && canWrite ? <input type="checkbox" checked={!off.has(i.id)} onChange={() => setOff((s) => { const n = new Set(s); if (!n.delete(i.id)) n.add(i.id); return n; })} aria-label={say(`Include ${i.who}`, `Include ${i.who}`)} /> : <span className={`bk-dir ${i.dir}`} aria-hidden />}
          <div className="bk-who"><b>{i.who}</b><span className="bk-date">{i.date}{showAccount ? ` · ${i.account}` : ""}</span>{i.details && <span className="bk-details" title={i.details}>{i.details}</span>}</div>
          <div className={`bk-amt ${i.dir}`}>{i.amountText}</div>
          <div className="bk-match">
            {i.match ? (
              <><b>{i.match.href ? <Link className="link" href={i.match.href}>{i.match.title}</Link> : i.match.title}</b><span>{i.match.covers}</span><span className="bk-why">{i.match.why}</span></>
            ) : (
              <span className="bk-why">{i.aside === "own_transfer" ? say("Transfer between your own accounts", "Transfer între conturile proprii") : i.aside === "bank_fee" ? say("Bank fee", "Comision bancar") : i.aside === "rule" ? say("You chose to always set this one aside", "Ai ales să fie pus mereu deoparte") : i.dir === "in" ? say("Who paid this?", "Cine a plătit?") : say("No invoice for this in Trackr", "Nicio factură pentru aceasta în Trackr")}</span>
            )}
          </div>
          {canWrite && (
            <div className="bk-acts">
              {i.match && <button type="button" className={`btn sm${i.group === "look" ? " primary" : ""}`} onClick={() => confirm([i])}>{say("Confirm", "Confirmă")}</button>}
              {i.aside === "rule" ? <button type="button" className="btn sm" onClick={() => run([i.id], () => say("Back in the list.", "Înapoi în listă."), () => undoAction([i.id]), "", false)}>{say("Bring back", "Adu înapoi")}</button>
                : i.aside === "own_transfer" ? null
                  : <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpenId(open ? null : i.id)}>{i.match ? say("Change", "Schimbă") : say("Choose", "Alege")}</button>}
            </div>
          )}
        </div>
        {open && canWrite && choices(i)}
      </li>
    );
  };

  function choices(i: InboxItem) {
    const pick = (to: Parameters<typeof assignAction>[1], text: string) => run([i.id], () => text, () => assignAction(i.id, to), i.dir === "in" ? say("That tenant has no unpaid rent to match.", "Acest chiriaș nu are chirie neplătită.") : say("This payment could not be recorded.", "Plata nu a putut fi înregistrată."));
    const form = (f: (d: FormData) => void) => (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); f(new FormData(e.currentTarget)); };
    return (
      <div className="bk-choices">
        {i.dir === "in" && (tenants.length ? (
          <form onSubmit={form((d) => { const t = tenants.find((x) => x.id === d.get("t")); if (t) pick({ tenantId: t.id }, say(`Matched to ${t.name}.`, `Potrivit cu ${t.name}.`)); })}>
            <label className="field"><span>{say("Paid by", "Plătit de")}</span><select name="t" required defaultValue="" autoFocus><option value="" disabled>{say("Choose a tenant", "Alege chiriașul")}</option>{tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <button className="btn sm primary" type="submit">{say("Match", "Potrivește")}</button>
          </form>
        ) : <p className="muted small">{say("No tenant owes rent right now.", "Niciun chiriaș nu datorează chirie acum.")}</p>)}
        {i.dir === "out" && bills.length > 0 && (
          <form onSubmit={form((d) => pick({ billId: String(d.get("b")) }, say("Invoice marked as paid.", "Factura e marcată ca plătită.")))}>
            <label className="field"><span>{say("Pays an invoice", "Plătește o factură")}</span><select name="b" required defaultValue="" autoFocus><option value="" disabled>{say("Choose an invoice", "Alege factura")}</option>{bills.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></label>
            <button className="btn sm primary" type="submit">{say("Mark as paid", "Marchează plătită")}</button>
          </form>
        )}
        {i.dir === "out" && properties.length > 0 && (
          <form onSubmit={form((d) => pick({ propertyId: String(d.get("p")), costLine: String(d.get("c")) }, say("Booked as a cost.", "Înregistrat ca și cost.")))}>
            <label className="field"><span>{say("Or a cost of", "Sau un cost al")}</span><select name="p" required defaultValue={properties.length === 1 ? properties[0]!.id : ""}><option value="" disabled>{say("Choose a property", "Alege proprietatea")}</option>{properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="field"><span>{say("Type", "Tip")}</span><select name="c" defaultValue="other_opex">{costLines.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
            <button className="btn sm" type="submit">{say("Book as a cost", "Înregistrează costul")}</button>
          </form>
        )}
        <div className="bk-more">
          {i.match && <button type="button" className="btn sm" onClick={() => run([i.id], () => say("That suggestion will not come back.", "Propunerea nu va mai apărea."), () => rejectAction(i.id), "", false)}>{say(`Not ${i.match.title}`, `Nu e ${i.match.title}`)}</button>}
          {i.group !== "aside" && <>
            <button type="button" className="btn sm" onClick={() => setAside(i, false)}>{i.dir === "in" ? say("Not rent, set aside", "Nu e chirie, pune deoparte") : say("Not a cost, set aside", "Nu e cost, pune deoparte")}</button>
            <button type="button" className="btn sm" onClick={() => setAside(i, true)}>{say(`Always set aside ${i.who}`, `Pune mereu deoparte ${i.who}`)}</button>
          </>}
        </div>
      </div>
    );
  }

  const nothing = !ready.length && !look.length && !ask.length;
  return (
    <div className="bk" ref={root} aria-busy={busy}>
      <div className="bk-bar">
        <div className="kind-seg" role="group" aria-label={say("Direction", "Direcție")}>
          {(["all", "in", "out"] as const).map((d) => <button key={d} type="button" className={dir === d ? "on" : undefined} aria-pressed={dir === d} onClick={() => setDir(d)}>{{ all: say("All", "Toate"), in: say("Money in", "Încasări"), out: say("Money out", "Plăți") }[d]}</button>)}
        </div>
        {canWrite && !nothing && <span className="bk-keys">{say("On a row: Enter confirms, C other choices, X sets aside", "Pe un rând: Enter confirmă, C alte opțiuni, X pune deoparte")}</span>}
      </div>

      {nothing && <div className="bk-clear"><b>{say("Everything is matched", "Totul este potrivit")}</b><span>{other.length ? say("Only payments without an invoice are left below.", "Mai jos au rămas doar plăți fără factură.") : say("New bank lines appear here on their own.", "Liniile noi din bancă apar aici singure.")}</span></div>}

      {ready.length > 0 && (
        <section className="bk-group ready">
          <header>
            <div><h2>{say(`${ready.length} ready to confirm`, `${ready.length} gata de confirmat`)}</h2><p>{say("The payer is recognised and the amount is exact.", "Plătitorul este recunoscut, iar suma este exactă.")}</p></div>
            {canWrite && <button type="button" className="btn primary bk-all" disabled={!picked.length} onClick={() => confirm(picked)}>{say(`Confirm ${picked.length}`, `Confirmă ${picked.length}`)}{(sumIn || sumOut) && <small>{[sumIn && `+${sumIn}`, sumOut && `−${sumOut}`].filter(Boolean).join("  ")}</small>}</button>}
          </header>
          <ul>{ready.map(row)}</ul>
        </section>
      )}
      {look.length > 0 && <section className="bk-group"><header><div><h2>{say(`${look.length} to check`, `${look.length} de verificat`)}</h2><p>{say("Trackr has a suggestion but is not certain.", "Trackr are o propunere, dar nu este sigur.")}</p></div></header><ul>{look.map(row)}</ul></section>}
      {ask.length > 0 && <section className="bk-group"><header><div><h2>{say(`${ask.length} received from someone unknown`, ask.length === 1 ? "1 încasare de la un necunoscut" : `${ask.length} încasări de la necunoscuți`)}</h2><p>{say("Say once who paid. The next payment from the same account is recognised.", "Spune o dată cine a plătit. Următoarea plată din același cont este recunoscută.")}</p></div></header><ul>{ask.map(row)}</ul></section>}
      {other.length > 0 && <details className="bk-group quiet" open={nothing && other.length <= 8}><summary><h2>{say(other.length === 1 ? "1 other payment out" : `${other.length} other payments out`, other.length === 1 ? "1 altă plată" : `${other.length} alte plăți`)}</h2><span>{say("No invoice in Trackr. Book them as costs or leave them.", "Fără factură în Trackr. Înregistrează-le ca și costuri sau lasă-le.")}</span></summary><ul>{other.map(row)}</ul></details>}
      {aside.length > 0 && <details className="bk-group quiet"><summary><h2>{say(`${aside.length} set aside automatically`, aside.length === 1 ? "1 pusă deoparte automat" : `${aside.length} puse deoparte automat`)}</h2><span>{say("Own transfers, bank fees and payers you chose.", "Transferuri proprii, comisioane și plătitorii aleși de tine.")}</span></summary><ul>{aside.map(row)}</ul></details>}

      {toast && <div className={`bk-toast${toast.bad ? " bad" : ""}`} role="status"><span>{toast.text}</span>{toast.undo && <button type="button" onClick={() => undo(toast.undo!)}>{say("Undo", "Anulează")}</button>}<button type="button" aria-label={say("Close", "Închide")} onClick={() => setToast(null)}>×</button></div>}
    </div>
  );
}

/** Brings a live connection up to date. Starts by itself right after the bank gave access. */
export function FeedSync({ id, auto, locale, disabled }: { id: string; auto: boolean; locale: Locale; disabled?: boolean }) {
  const say = sayer(locale);
  const [busy, start] = useTransition();
  const [note, setNote] = useState<string | null>(null);
  const began = useRef(false);
  const sync = useCallback(() => start(async () => {
    const s = sayer(locale);
    const r = await syncFeedAction(id).catch(() => ({ added: 0, confirmed: 0, error: s("The sync did not finish. Try again.", "Sincronizarea nu s-a terminat. Încearcă din nou.") }));
    setNote(r.error ?? (r.added ? s(`${r.added} new transactions${r.confirmed ? `, ${r.confirmed} matched` : ""}`, `${r.added} tranzacții noi${r.confirmed ? `, ${r.confirmed} potrivite` : ""}`) : s("Up to date", "La zi")));
  }), [id, locale]);
  useEffect(() => { if (auto && !began.current) { began.current = true; sync(); } }, [auto, sync]);
  return <><span className="muted small" role="status">{busy ? say("Fetching transactions…", "Se preiau tranzacțiile…") : note}</span><button type="button" className="btn sm" onClick={sync} disabled={busy || disabled}>{say("Refresh now", "Actualizează acum")}</button></>;
}
