export default function AdminUnderlineTabs({ value, onChange, tabs, ariaLabel = "Sections", className = "" }) {
  function move(event) {
    const buttons = Array.from(event.currentTarget.querySelectorAll('[role="tab"]'));
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    const next = { ArrowLeft: (index + buttons.length - 1) % buttons.length, ArrowRight: (index + 1) % buttons.length,
      Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next].focus();
    onChange(tabs[next].value);
  }
  return <div className={`border-b border-border ${className}`} role="tablist" onKeyDown={move} aria-label={ariaLabel}>
    <div className="flex flex-wrap gap-1">{tabs.map((tab) => {
      const active = tab.value === value;
      const Icon = tab.icon;
      return <button key={tab.value} className={`border-b-2 px-3 py-2 text-sm font-semibold motion-safe:transition-colors focus:outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ink ${active ? "border-primary-ink text-primary-ink" : "border-transparent text-text-secondary hover:border-primary-ink hover:text-primary-ink"}`}
        aria-label={tab.status && typeof tab.label === "string" ? tab.label : undefined} aria-description={tab.status || undefined} type="button" role="tab" tabIndex={active || (!tabs.some((item) => item.value === value) && tab === tabs[0]) ? 0 : -1} aria-selected={active} onClick={() => onChange(tab.value)}>{Icon ? <Icon size={15} aria-hidden="true" className="mr-1.5 inline-block align-text-bottom" /> : null}{tab.label}{tab.status ? <span className="admin-tab-status" aria-hidden="true">{tab.status}</span> : null}</button>;
    })}</div>
  </div>;
}
