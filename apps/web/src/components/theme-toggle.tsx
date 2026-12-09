"use client";

import { useEffect, useState } from "react";
import { Icon } from "./icons";

export type Theme = "light" | "dark" | "system";

/** Light / dark / follow the computer. Remembered in a cookie so the page renders in the right colours. */
export function ThemeToggle({ initial, labels }: { initial: Theme; labels: Record<Theme, string> }) {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.cookie = `trackr_theme=${theme}; path=/; max-age=31536000; samesite=lax`;
  }, [theme]);
  return (
    <div className="seg" role="radiogroup" aria-label="Theme">
      {(["light", "dark", "system"] as const).map((t) => (
        <button key={t} type="button" role="radio" aria-checked={theme === t} aria-label={labels[t]} title={labels[t]} className={theme === t ? "on" : undefined} onClick={() => setTheme(t)} data-theme-choice={t}>
          <Icon name={t === "light" ? "sun" : t === "dark" ? "moon" : "system"} />
        </button>
      ))}
    </div>
  );
}

/** Calls back whenever the colours on screen change (theme switch or the computer's own setting). */
export function onThemeChange(cb: () => void): () => void {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", cb);
  return () => {
    mo.disconnect();
    mq.removeEventListener("change", cb);
  };
}
