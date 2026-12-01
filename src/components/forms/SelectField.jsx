import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import FloatingLayer from "../ui/FloatingLayer.jsx";

/** Canonical Admin selection: portaled options, search and native form validation. */
export default function SelectField({
  label,
  value,
  options = [],
  onChange,
  placeholder = "Select",
  disabled = false,
  error,
  helper,
  required = false,
  searchable = false,
  onSearchChange,
  searchPlaceholder = "Search…",
  emptyText = "No options found",
  buttonRef,
  className = "",
  buttonClassName = "",
  footerAction = null,
  ariaLabel,
}) {
  const [isOpen, setIsOpen] = useState(false),
    [query, setQuery] = useState("");
  const containerRef = useRef(null),
    triggerRef = useRef(null),
    optionRefs = useRef([]);
  const id = useId();
  const showSearch = searchable === "auto" ? options.length > 7 : Boolean(searchable);
  const selectedOption = options.find(
    (option) => String(option.value) === String(value),
  );
  const filteredOptions = useMemo(
    () =>
      onSearchChange ? options : options.filter((option) =>
        `${option.searchText ?? option.label} ${option.description || ""}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    [options, query, onSearchChange],
  );
  const optionGroups = [];
  filteredOptions.forEach((option, index) => {
    const previousGroup = optionGroups.at(-1);
    if (!previousGroup || previousGroup.label !== option.group) {
      optionGroups.push({ label: option.group, options: [] });
    }
    optionGroups.at(-1).options.push({ option, index });
  });
  useEffect(() => {
    if (!isOpen && query) {
      setQuery("");
      onSearchChange?.("");
    }
  }, [isOpen, query, onSearchChange]);
  function closeSelect() {
    setIsOpen(false);
    triggerRef.current?.focus();
  }
  function selectOption(option) {
    if (!option.disabled) {
      onChange(option.value);
      closeSelect();
    }
  }
  function moveFocus(direction, from = -1) {
    const enabled = filteredOptions
      .map((o, i) => (o.disabled ? -1 : i))
      .filter((i) => i >= 0);
    if (!enabled.length) return;
    const position = enabled.indexOf(from);
    const next =
      direction === "first"
        ? enabled[0]
        : direction === "last"
          ? enabled.at(-1)
          : enabled[(position + direction + enabled.length) % enabled.length];
    optionRefs.current[next]?.focus();
  }
  function optionKey(event, index) {
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      moveFocus(
        event.key === "Home"
          ? "first"
          : event.key === "End"
            ? "last"
            : event.key === "ArrowDown"
              ? 1
              : -1,
        index,
      );
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSelect();
    }
    if (event.key === "Tab") setIsOpen(false);
  }
  function renderOption({ option, index }) {
    return <button
      key={option.value}
      ref={(node) => { optionRefs.current[index] = node; }}
      role="option"
      aria-label={option.searchText}
      aria-selected={String(option.value) === String(value)}
      className="admin-select-option"
      type="button"
      disabled={option.disabled}
      onKeyDown={(event) => optionKey(event, index)}
      onClick={() => selectOption(option)}
    >
      <span>
        <strong>{option.label}</strong>
        {option.description && <small>{option.description}</small>}
      </span>
      {String(option.value) === String(value) && <Check size={15} aria-hidden="true" />}
    </button>;
  }
  const footerContent =
    typeof footerAction === "function"
      ? footerAction({ close: closeSelect })
      : footerAction;
  return (
    <div
      className={`admin-select relative min-w-0 ${className}`}
      ref={containerRef}
    >
      {label && (
        <div id={`${id}-label`} className="admin-form-field-label mb-2">
          {label} {required && <span className="text-rose-500">*</span>}
        </div>
      )}
      <button
        ref={node => {
          triggerRef.current = node;
          if (typeof buttonRef === "function") buttonRef(node);
          else if (buttonRef) buttonRef.current = node;
        }}
        type="button"
        className={`admin-select-trigger control ${buttonClassName}`}
        title={selectedOption?.selectedLabel ? selectedOption.label : undefined}
        aria-label={ariaLabel}
        aria-labelledby={!ariaLabel && label ? `${id}-label` : undefined}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? `${id}-options` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-value${error || helper ? ` ${id}-message` : ""}`}
        disabled={disabled}
        onClick={() => setIsOpen(!isOpen)}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
      >
        <span
          id={`${id}-value`}
          className={!selectedOption ? "text-text-secondary" : ""}
        >
          {selectedOption?.selectedLabel ? <>
            <span aria-hidden="true">{selectedOption.selectedLabel}</span>
            <span className="sr-only">{selectedOption.label}</span>
          </> : selectedOption?.label ?? placeholder}
        </span>
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={isOpen ? "rotate-180" : ""}
        />
      </button>
      {required && (
        <input
          className="admin-select-validation"
          tabIndex={-1}
          aria-hidden="true"
          required
          disabled={disabled}
          value={value ?? ""}
          onChange={() => {}}
          onInvalid={(event) => {
            event.preventDefault();
            triggerRef.current?.focus();
          }}
        />
      )}
      {(error || helper) && (
        <div
          id={`${id}-message`}
          className={`admin-form-field-message mt-1 ${error ? "text-rose-600" : ""}`}
        >
          {error || helper}
        </div>
      )}
      <FloatingLayer
        open={isOpen}
        onOpenChange={(open) => {
          setIsOpen(open);
          if (!open) triggerRef.current?.focus();
        }}
        anchorRef={triggerRef}
        minWidth={224}
        maxHeight={360}
        align="start"
        estimatedHeight={320}
        focusOnOpen
        className="admin-select-popover"
      >
        {showSearch && (
          <div className="admin-select-search">
            <Search size={14} aria-hidden="true" />
            <input
              className="control"
              value={query}
              aria-label={`Search ${ariaLabel || label || "options"}`}
              onChange={(event) => {
                setQuery(event.target.value);
                onSearchChange?.(event.target.value);
              }}
              placeholder={searchPlaceholder}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveFocus("first");
                }
              }}
            />
          </div>
        )}
        <div
          id={`${id}-options`}
          role="listbox"
          aria-label={ariaLabel || label || placeholder}
          className="admin-select-options"
        >
          {optionGroups.map((group) => group.label ? (
            <div role="group" aria-label={group.label} key={group.options[0].option.value}>
              <div className="px-3 pb-1 pt-2 type-caption font-semibold text-text-secondary" aria-hidden="true">{group.label}</div>
              {group.options.map(renderOption)}
            </div>
          ) : group.options.map(renderOption))}
          {!filteredOptions.length && (
            <p className="p-3 text-sm text-text-secondary">{emptyText}</p>
          )}
        </div>
        {footerContent && (
          <div className="mt-2 border-t border-border pt-2">
            {footerContent}
          </div>
        )}
      </FloatingLayer>
    </div>
  );
}
