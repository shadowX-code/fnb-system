import { Children, Fragment, cloneElement, isValidElement, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import ActionMenu from "../ui/ActionMenu.jsx";
import SelectField from "../forms/SelectField.jsx";

export function allFilterOption(value = "all") {
  return { value, label: "All" };
}

export const ALL_FILTER_OPTION = Object.freeze(allFilterOption());

export function AdminOutletField({ value, onChange, options = [], allowAll = false, allValue = "all", label = "Outlet", ariaLabel = label, searchable = false }) {
  const outletOptions = allowAll ? [allFilterOption(allValue), ...options] : options;
  return <SelectField label={label} ariaLabel={ariaLabel} value={value} onChange={onChange} options={outletOptions} searchable={searchable} />;
}

function filterSelection(field) {
  if (!isValidElement(field)) return field;
  if (field.type === SelectField) {
    const options = field.props.options?.map((option) =>
      (option.value === "" || option.value === "all") && /^All\s/i.test(option.label)
        ? { ...option, label: ALL_FILTER_OPTION.label } : option);
    return cloneElement(field, { options, searchable: field.props.searchable ?? "auto" });
  }
  return field.props.children ? cloneElement(field, { children: Children.map(field.props.children, filterSelection) }) : field;
}

function labelForField(field) {
  return String(isValidElement(field) ? field.props.label || field.props["aria-label"] || "" : "").toLowerCase();
}

function roleForField(field) {
  const declaredRole = isValidElement(field) ? field.props.adminFilterRole || field.type?.adminFilterRole : null;
  if (declaredRole) return declaredRole;
  const label = labelForField(field);
  if (label.includes("date range")) return "date-range";
  if (/(date|period|month|from|to)/.test(label)) return "period";
  return "filter";
}

function widthForField(field) {
  const role = roleForField(field);
  if (role === "search") return "w-full min-w-0 sm:flex-[1_1_280px]";
  if (role === "date-range-navigation") return "w-full sm:w-[320px]";
  if (role === "date-range") return "w-full sm:w-[220px]";
  if (role === "legal-entity") return "w-full sm:w-[320px]";
  return "w-full sm:w-[180px]";
}

function slotItems(value, parentKey) {
  return Children.toArray(value).flatMap((field, index) => {
    const key = `${parentKey}/${isValidElement(field) ? field.key ?? index : index}`;
    // Children.toArray assigns keys relative to each fragment.
    if (isValidElement(field) && field.type === Fragment) return slotItems(field.props.children, key);
    return field ? [{ field, key }] : [];
  });
}

function standardFieldOrder(field) {
  const label = String(isValidElement(field) ? field.props.label || "" : "").toLowerCase();
  if (label.includes("search")) return 0;
  if (label === "date") return 1;
  if (label === "to") return 2;
  return 3;
}

export default function AdminFilterToolbar({
  outlet,
  period,
  periodWidth,
  search,
  filters,
  children,
  moreFilters,
  moreFiltersIconOnly = false,
  activeFilters = [],
  onClear,
  secondaryActions,
  primaryActions,
  sortChildren = false,
  compact = false,
  presentation = "surface",
  denseFields = false,
  periodAfterFilters = false,
  searchAfterFilters = false,
  className = "",
  ariaLabel = "Filters",
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  function filterSlot({ field, key }) {
    return { field, key, slot: "filter", role: roleForField(field), width: widthForField(field) };
  }
  const childrenInOrder = slotItems(children, "children");
  if (sortChildren) childrenInOrder.sort((left, right) => standardFieldOrder(left.field) - standardFieldOrder(right.field));

  const periodField = period && { field: period, key: "period", slot: "period", role: roleForField(period), width: periodWidth || widthForField(period) };
  const searchField = search && { field: search, key: "search", slot: "search", role: "search", width: "w-full min-w-0 sm:flex-[1_1_280px]" };
  const fields = [
    outlet && { field: outlet, key: "outlet", slot: "outlet", role: "outlet", width: "w-full sm:w-[230px]" },
    !periodAfterFilters && periodField,
    !searchAfterFilters && searchField,
    ...slotItems(filters, "filters").map(filterSlot),
    ...childrenInOrder.map(filterSlot),
    searchAfterFilters && searchField,
    periodAfterFilters && periodField,
  ].filter(Boolean);

  return (
    <section className={`admin-filter-toolbar w-full min-w-0 ${presentation === "inline" ? "" : "rounded-lg border border-border bg-surface/80 shadow-sm"} ${compact ? "admin-filter-toolbar-compact" : ""} ${className}`.trim()} aria-label={ariaLabel} data-admin-filter-toolbar data-admin-filter-presentation={presentation} data-admin-filter-density={denseFields ? "dense" : "normal"}>
      <div className="admin-filter-toolbar-row flex flex-wrap items-end">
        <div className={`flex min-w-0 ${presentation === "inline" ? "flex-auto" : "flex-[1_1_360px]"} flex-wrap items-end`} data-admin-filter-fields>
          {fields.map(({ field, key, slot, role, width }) => <div className={`${denseFields ? role === "outlet" ? "w-full sm:w-[200px]" : role === "search" ? "w-full min-w-0 sm:flex-[1_1_240px]" : role === "period" || role === "date-range" || role === "date-range-navigation" || role === "legal-entity" ? width : "w-full sm:w-[150px]" : width} ${role === "search" ? "min-w-0" : "min-w-0 shrink-0"} admin-filter-field`.trim()} data-admin-filter-slot={slot} data-admin-filter-role={role} key={key}>{filterSelection(field)}</div>)}
        </div>
        {moreFilters || activeFilters.length || secondaryActions || primaryActions ? <div className="flex w-full flex-wrap items-end sm:w-auto sm:justify-end" data-admin-filter-actions>
          {moreFilters ? <ActionMenu open={moreOpen} onOpenChange={setMoreOpen} align="right" width={340} ariaLabel="More filters" trigger={({ toggle, ariaLabel: menuLabel }) => <button className={`btn-secondary h-10 shrink-0 px-3 text-sm ${moreOpen ? "border-primary/40 bg-primary/5 text-primary" : ""}`} type="button" aria-label={menuLabel} title={moreFiltersIconOnly ? menuLabel : undefined} aria-expanded={moreOpen} onClick={toggle}><SlidersHorizontal size={15} />{!moreFiltersIconOnly && " Filters"}</button>}><div className="grid gap-3 p-1">{filterSelection(moreFilters)}</div></ActionMenu> : null}
          {activeFilters.length ? <button className="btn-secondary h-10 shrink-0 px-3 text-sm" type="button" onClick={onClear}>Clear all</button> : null}
          {secondaryActions ? <div className="flex flex-wrap gap-2">{secondaryActions}</div> : null}
          {primaryActions ? <div className="flex flex-wrap gap-2">{primaryActions}</div> : null}
        </div> : null}
      </div>
      {activeFilters.length ? <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3" aria-label="Active filters"><span className="text-xs font-semibold text-text-muted">Filtered by</span>{activeFilters.map((filter) => <span className="inline-flex h-7 items-center gap-1 rounded-full border border-primary/15 bg-primary/5 py-0.5 pl-2.5 pr-1 text-xs font-semibold text-primary" key={filter.key}><span>{filter.label}: {filter.value}</span><button className="inline-flex h-5 w-5 items-center justify-center rounded-full text-primary/70 transition hover:bg-primary/10 hover:text-primary" type="button" aria-label={`Remove ${filter.label} filter`} onClick={filter.onRemove}><X size={13} /></button></span>)}</div> : null}
    </section>
  );
}
