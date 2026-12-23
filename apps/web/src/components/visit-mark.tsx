"use client";

import { useEffect } from "react";

const GAP = 6 * 3_600_000;

/** Remembers in a cookie when the overview was last open, so the next visit can say what changed. A visit ends after six quiet hours. */
export function VisitMark() {
  useEffect(() => {
    const m = /(?:^|; )trackr_visit=(\d+)\.(\d+)/.exec(document.cookie);
    const now = Date.now();
    const at = m ? Number(m[1]) : now;
    const prev = m ? Number(m[2]) : 0;
    const next = now - at > GAP ? at : prev;
    document.cookie = `trackr_visit=${now}.${next}; path=/; max-age=31536000; samesite=lax`;
  }, []);
  return null;
}
