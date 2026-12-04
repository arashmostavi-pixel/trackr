"use client";

export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className="btn noprint" onClick={() => window.print()}>
      {label}
    </button>
  );
}

/** Ticks or clears every checkbox with the given name in the surrounding form. */
export function TickAll({ name, label }: { name: string; label: string }) {
  return (
    <label style={{ display: "inline-flex", gap: 6, alignItems: "center", color: "var(--ink)" }}>
      <input
        type="checkbox"
        onChange={(e) => {
          const form = e.currentTarget.closest("form");
          form?.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][name="${name}"]`).forEach((box) => {
            box.checked = e.currentTarget.checked;
          });
        }}
      />
      {label}
    </label>
  );
}

/** A submit button that asks first; used for deletes and other irreversible actions. */
export function ConfirmButton({ label, message, className = "btn danger sm" }: { label: string; message: string; className?: string }) {
  return (
    <button
      type="submit"
      className={className}
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {label}
    </button>
  );
}
