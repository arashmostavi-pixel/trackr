"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Two things every form in the app gets without asking for them.
 *
 * 1. The result is always seen. After a save the page shows a notice at its top; when the browser
 *    has scrolled to the part being edited, that notice is out of sight, so the same words also
 *    appear in a corner message.
 * 2. A refused form keeps what was typed. The last values submitted are held in this tab only,
 *    put back when the page returns with an error, and dropped after a success. Passwords and
 *    files are never kept.
 */
const KEY = "trackr.form";
type Saved = { path: string; id: string; values: [string, string][] };

const formId = (f: HTMLFormElement) => {
  // The set of field names tells two forms on one page apart; hidden ids tell two rows apart.
  const names = [...f.elements].map((e) => (e as HTMLInputElement).name).filter((n) => n && !n.startsWith("$"));
  const hidden = [...f.querySelectorAll<HTMLInputElement>('input[type="hidden"]')].filter((i) => i.name && !i.name.startsWith("$")).map((i) => `${i.name}=${i.value}`);
  return [...new Set(names)].join(",") + "|" + hidden.join(",");
};

export function Feedback({ close, asOfNote }: { close: string; asOfNote: string }) {
  const path = usePathname();
  const sp = useSearchParams();
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const onSubmit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (!f.closest(".main") || f.getAttribute("method")?.toLowerCase() === "get") return;
      const skip = new Set([...f.querySelectorAll<HTMLInputElement>('input[type="password"], input[type="file"], input[type="hidden"]')].map((i) => i.name));
      const values = [...new FormData(f)].filter(([k, v]) => k && !k.startsWith("$") && !skip.has(k) && typeof v === "string") as [string, string][];
      if (values.length < 2) return;
      try { sessionStorage.setItem(KEY, JSON.stringify({ path: location.pathname, id: formId(f), values } satisfies Saved)); } catch { /* private window */ }
    };
    document.addEventListener("submit", onSubmit, true);
    return () => document.removeEventListener("submit", onSubmit, true);
  }, []);

  // The browser tab says which page it is; the history and a row of tabs become readable.
  useEffect(() => {
    const id = setInterval(() => {
      const h = document.querySelector<HTMLElement>(".main h1");
      if (!h || document.querySelector(".route-loading")) return;
      document.title = `${h.innerText.replace(/\s+/g, " ").trim()} · Nerva`;
      clearInterval(id);
    }, 150);
    return () => clearInterval(id);
  }, [path]);

  useEffect(() => {
    const failed = sp.has("error");
    const run = () => {
      let saved: Saved | null = null;
      try { saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Saved | null; sessionStorage.removeItem(KEY); } catch { /* none */ }
      let target: HTMLFormElement | undefined;
      if (failed && saved && saved.path === location.pathname) {
        target = [...document.querySelectorAll<HTMLFormElement>(".main form")].find((f) => formId(f) === saved!.id);
        if (target) {
          const by = new Map<string, string[]>();
          for (const [k, v] of saved.values) by.set(k, [...(by.get(k) ?? []), v]);
          for (const el of target.elements) {
            const x = el as HTMLInputElement;
            if (!x.name || x.name.startsWith("$") || x.type === "hidden" || x.type === "password" || x.type === "file") continue;
            const v = by.get(x.name);
            // Anything the person has already changed again is theirs.
            const el2 = el as unknown as HTMLSelectElement;
            const touched = x.type === "checkbox" || x.type === "radio" ? x.checked !== x.defaultChecked
              : el.tagName === "SELECT" ? !(el2.selectedOptions[0]?.defaultSelected || ![...el2.options].some((o) => o.defaultSelected)) : x.value !== x.defaultValue;
            if (touched) continue;
            if (x.type === "checkbox" || x.type === "radio") x.checked = !!v?.includes(x.value);
            else if (v) x.value = v.length > 1 ? v.shift()! : v[0]!;
          }
          for (let d = target.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
          target.scrollIntoView({ block: "center" });
        }
      }
      const n = document.querySelector<HTMLElement>('.main .notice.err[role="alert"], .main .notice.ok[role="status"]');
      if (!n) return;
      const r = n.getBoundingClientRect();
      if (r.bottom > 60 && r.top < innerHeight - 40 && r.height > 0) return;
      setToast({ text: n.innerText.trim(), bad: n.classList.contains("err") });
    };
    setToast(null);
    // After the browser has jumped to the page's #part, and the content is in.
    let tries = 0;
    let id: ReturnType<typeof setTimeout>;
    const wait = () => { if (document.querySelector(".route-loading") && tries++ < 50) id = setTimeout(wait, 100); else run(); };
    id = setTimeout(wait, 120);
    return () => clearTimeout(id);
  }, [path, sp]);

  useEffect(() => {
    clearTimeout(timer.current);
    if (toast) timer.current = setTimeout(() => setToast(null), toast.bad ? 12_000 : 6000);
    return () => clearTimeout(timer.current);
  }, [toast]);

  const asOf = sp.get("asOf");
  const past = asOf && /^\d{4}-\d{2}(-\d{2})?$/.test(asOf) && asOf < new Date().toISOString().slice(0, asOf.length) && /^\/(debt|collections|tenants|costs|bank|month-end|efactura|development)(\/|$)/.test(path);
  if (!toast) return past ? <div className="bk-toast" role="status"><span>{asOfNote}</span></div> : null;
  return (
    <div className={`bk-toast${toast.bad ? " bad" : ""}`} role={toast.bad ? "alert" : "status"}>
      <span>{toast.text}</span>
      <button type="button" aria-label={close} onClick={() => setToast(null)}>×</button>
    </div>
  );
}
