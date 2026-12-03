export default function ToggleField({ label, ariaLabel, helper, checked, onChange, disabled = false, density = "standard", className = "" }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={ariaLabel}
      aria-checked={checked}
      disabled={disabled}
      className={`flex items-center justify-between text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ink disabled:cursor-not-allowed disabled:opacity-60 ${
        density === "compact" ? "min-h-9 gap-2 rounded-control px-2 hover:bg-surface-nested"
          : "w-full gap-4 rounded-xl border border-border bg-white p-3 hover:border-slate-300 disabled:bg-slate-50"
      } ${className}`.trim()}
      onClick={() => onChange(!checked)}
    >
      <span className="min-w-0">
        <strong className="block text-sm text-text-primary">{label}</strong>
        {helper ? <small className="mt-0.5 block text-xs leading-5 text-text-secondary">{helper}</small> : null}
      </span>
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? "bg-primary" : "bg-slate-300"}`} aria-hidden="true">
        <i className={`absolute top-1 h-4 w-4 rounded-full bg-white transition ${checked ? "left-6" : "left-1"}`} />
      </span>
    </button>
  );
}
