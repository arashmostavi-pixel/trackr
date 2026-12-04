"use client";

export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" className="btn noprint" onClick={() => window.print()}>
      {label}
    </button>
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
