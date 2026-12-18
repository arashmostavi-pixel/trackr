"use client";

export function PrintButton({ label, primary }: { label: string; primary?: boolean }) {
  return (
    <button type="button" className={`btn noprint${primary ? " primary" : ""}`} onClick={() => window.print()}>
      {label}
    </button>
  );
}

/** Ticks or clears every checkbox with the given name in the surrounding form. */
export function TickAll({ name, label }: { name: string; label: string }) {
  return (
    <label className="check">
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

/** A select that submits its form when changed. */
export function AutoSelect({ name, defaultValue, options, label }: { name: string; defaultValue: string; options: { value: string; label: string }[]; label: string }) {
  return (
    <select name={name} defaultValue={defaultValue} aria-label={label} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** A header checkbox that ticks every row checkbox with the same name in its form. */
export function SelectAll({ name = "id", label }: { name?: string; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      title={label}
      onChange={(e) => {
        const form = e.currentTarget.closest("form");
        form?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`).forEach((b) => {
          if (!b.disabled) b.checked = e.currentTarget.checked;
        });
      }}
    />
  );
}
