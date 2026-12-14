/**
 * Tenant names never reach the AI when the organization hides them: each tenant gets a stable
 * label from its id ("Tenant 4F2A9C"), names typed by the user are swapped for labels before the
 * question is sent, and labels in the answer are swapped back to names before it is shown.
 */
export class TenantMask {
  private byLabel = new Map<string, string>();
  private names: { name: string; label: string }[] = [];

  constructor(readonly on: boolean, tenants: { id: string; name: string }[]) {
    for (const t of tenants) {
      const label = TenantMask.labelOf(t.id);
      this.byLabel.set(label, t.name);
      if (t.name.trim().length >= 3) this.names.push({ name: t.name, label });
    }
    // Longest first, so "Alfa Group SRL" is replaced before "Alfa".
    this.names.sort((a, b) => b.name.length - a.name.length);
  }

  static labelOf(id: string) {
    return `Tenant ${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
  }

  /** A tenant's name as the AI sees it. */
  name(id: string, real: string) {
    return this.on ? TenantMask.labelOf(id) : real;
  }

  /** The user's text with tenant names replaced by labels. */
  hide(text: string) {
    if (!this.on) return text;
    let out = text;
    for (const n of this.names) {
      const re = new RegExp(n.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      out = out.replace(re, n.label);
    }
    return out;
  }

  /** The AI's text with labels replaced by names. */
  show(text: string) {
    if (!this.on) return text;
    return text.replace(/Tenant [0-9A-F]{6}\b/g, (l) => this.byLabel.get(l) ?? l);
  }

  /** How many characters at the end of a streamed chunk might still be the start of a label. */
  static pending(text: string) {
    const i = text.lastIndexOf("Tenant ");
    if (i >= 0 && text.length - i < 13 && /^Tenant [0-9A-F]{0,5}$/.test(text.slice(i))) return text.length - i;
    for (let k = Math.min(6, text.length); k > 0; k--) if ("Tenant ".startsWith(text.slice(-k))) return k;
    return 0;
  }
}

/** Output helpers: units always spelled out, so the model never has to guess a scale. */
export const pctS = (v: number | null | undefined, digits = 1) => (v == null || !Number.isFinite(v) ? null : `${(v * 100).toFixed(digits)}%`);
export const xS = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : `${v.toFixed(2)}x`);
export const int = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v));
export const yrs = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : `${v.toFixed(1)} years`);
