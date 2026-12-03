import { useEffect, useRef } from "react";
import { ArrowLeft, X } from "lucide-react";

const widthClasses = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-[720px]",
  xl: "max-w-[880px]",
};

export default function Drawer({
  open = true,
  title,
  description,
  status,
  eyebrow,
  children,
  footer,
  onClose,
  onBack,
  backLabel = "Back",
  width = "lg",
  header,
  className = "",
  bodyClassName = "",
  footerClassName = "",
  closeOnOverlay = true,
  closeOnEscape = true,
}) {
  const panelRef = useRef(null), closeRef = useRef(onClose), escapeRef = useRef(closeOnEscape);
  closeRef.current = onClose; escapeRef.current = closeOnEscape;
  const widthClass = widthClasses[width] ?? widthClasses.lg;

  useEffect(() => {
    if (!open) return;
    const panel=panelRef.current, previous=document.activeElement;
    const initialFocus = panel?.querySelector('[data-drawer-close]:not(:disabled)');
    // Pointer openings focus the panel. Keyboard openings retain a visible close target.
    const keyboardTrigger = previous && previous !== document.body && previous.matches(":focus-visible");
    (keyboardTrigger && initialFocus ? initialFocus : panel)?.focus({ preventScroll: true });
    const key=event=>{
      if(event.defaultPrevented || event.target.closest('[role="dialog"]')!==panel)return;
      if(event.key==='Escape'&&panel.querySelector('[data-floating-ancestors]'))return;
      if(event.key==='Escape'&&escapeRef.current){event.preventDefault();closeRef.current?.();}
      if(event.key!=='Tab')return;
      const items=[...panel.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')].filter(el=>el.getClientRects().length&&el.closest('[role="dialog"]')===panel),first=items[0],last=items.at(-1);
      if(!first){event.preventDefault();panel.focus();}
      else if(event.shiftKey&&(document.activeElement===first||document.activeElement===panel)){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&(document.activeElement===last||document.activeElement===panel)){event.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('keydown',key);if(previous?.isConnected)previous.focus?.();};
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-drawer-layer flex justify-end bg-slate-950/30 backdrop-blur-[2px]">
      <button
        className="flex-1 cursor-default"
        type="button"
        tabIndex={-1}
        aria-label="Close drawer backdrop"
        onClick={closeOnOverlay ? onClose : undefined}
      />
      <aside ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} className={`outline-none relative z-modal-content-layer flex h-full w-full ${widthClass} flex-col border-l border-border bg-surface shadow-2xl ${className}`}>
        {header === false ? null : header ?? (
          <header className="sticky top-0 z-sticky-layer shrink-0 border-b border-border bg-surface/95 p-4 shadow-sm backdrop-blur">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {onBack ? (
                  <button className="mb-2 inline-flex items-center gap-1.5 type-caption font-bold text-text-secondary transition hover:text-primary-ink" type="button" onClick={onBack}>
                    <ArrowLeft size={14} />
                    {backLabel}
                  </button>
                ) : null}
                {eyebrow ? <div className="type-micro font-black uppercase tracking-[0.14em] text-primary-ink">{eyebrow}</div> : null}
                {status ? <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  {title ? <h2 className="min-w-0 break-words type-section-title font-bold text-text-primary">{title}</h2> : null}
                  {status}
                </div> : title ? <h2 className="mt-0.5 truncate type-section-title font-bold text-text-primary">{title}</h2> : null}
                {description ? <p className="mt-1 type-body-sm text-text-secondary">{description}</p> : null}
              </div>
              <button className="icon-btn shrink-0" type="button" onClick={onClose} aria-label="Close drawer" data-drawer-close disabled={!onClose}>
                <X size={17} />
              </button>
            </div>
          </header>
        )}
        <div className={`min-h-0 flex-1 overflow-y-auto p-4 ${bodyClassName}`}>{children}</div>
        {footer ? (
          <footer className={`sticky bottom-0 z-sticky-layer flex flex-wrap items-center justify-end gap-[12px] shrink-0 border-t border-border bg-surface/95 p-3 shadow-[0_-10px_24px_rgba(15,23,42,0.06)] backdrop-blur ${footerClassName}`}>
            {footer}
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
