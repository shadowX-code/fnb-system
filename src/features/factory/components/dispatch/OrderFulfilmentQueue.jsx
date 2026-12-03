import { useState } from "react";
import AsyncDataSurface from "../../../../components/feedback/AsyncDataSurface.jsx";
import AdminSearchField from "../../../../components/forms/AdminSearchField.jsx";
import SelectField from "../../../../components/forms/SelectField.jsx";
import AdminFilterToolbar, { allFilterOption } from "../../../../components/layout/AdminFilterToolbar.jsx";
import { AdminCursorPagination } from "../../../../components/tables/AdminPagination.jsx";
import { factoryService } from "../../../../services/factoryService.js";
import { salesModes } from "../../utils/agentshipLabels.js";
import useResource from "../../hooks/useAgentshipResource.js";
import { FactoryDataSurface, FactoryTable } from "../FactoryDataDisplay.jsx";
import FactoryRowActions from "../FactoryRowActions.jsx";
import { dispatchScope, FulfilmentMethodBadge, FulfilmentStatus, fulfilmentActionLabel, methodLabel, modeLabel, stageLabel } from "./fulfilmentPresentation.jsx";

export { fulfilmentActionLabel, stageLabel };

const filterOptions = [
  { key: "mode", label: "Sales Channel", options: Object.entries({ ...salesModes, direct: "Direct Sales" }) },
  { key: "method", label: "Delivery Method", options: ["delivery", "pickup"].map(value => [value, methodLabel(value)]) },
  { key: "progress", label: "Fulfilment Status", options: ["pending", "preparing", "packed", "ready_for_collection"].map(value => [value, stageLabel[value]]) },
];
const initialFilters = { search: "", mode: "", method: "", progress: "" };
const pageSize = 25;

export default function OrderFulfilmentQueue({ can, onOpen, revision }) {
  const [filters, setFilters] = useState(initialFilters);
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const load = useResource(() => factoryService.factoryAgentshipFulfilment("queue", null, {
    ...filters, offset: page * pageSize,
  }), JSON.stringify([filters, page, revision, retry]));
  const refresh = () => setRetry(value => value + 1);
  const updateFilter = (key, value) => {
    setFilters(current => ({ ...current, [key]: value }));
    setPage(0);
  };
  const filtered = Object.values(filters).some(value => value.trim());
  const columns = [
    { key: "number", label: "Order Reference", className: "font-semibold" },
    { key: "buyer", label: "Buyer", className: "break-words" },
    { key: "mode", label: "Sales Channel", render: row => modeLabel(row.mode) },
    { key: "method", label: "Delivery Method", render: row => <FulfilmentMethodBadge method={row.method} /> },
    { key: "quantity", label: "Packs", align: "right" },
    { key: "progress", label: "Fulfilment Status", render: row => <FulfilmentStatus value={row.progress} /> },
    { key: "actions", label: "Actions", align: "right", render: row => {
      const canOperate = row.dispatch_id
        ? can(dispatchScope + "edit") || can(dispatchScope + "complete")
        : can(dispatchScope + "create");
      const open = () => onOpen({ id: row.id });
      return <FactoryRowActions onView={canOperate ? undefined : open} viewLabel="View fulfilment"
        primaryAction={canOperate ? { label: fulfilmentActionLabel(row.progress), onClick: open } : null} />;
    } },
  ];

  return <div className="space-y-4">
    <AdminFilterToolbar compact denseFields ariaLabel="Pending Fulfilment filters"
      search={<AdminSearchField label="Search" placeholder="Search order reference, buyer..." value={filters.search}
        maxLength={120} onChange={value => updateFilter("search", value)} />}
      filters={filterOptions.map(({ key, label, options }) => <SelectField key={key} label={label} value={filters[key]}
        options={[allFilterOption(""), ...options.map(([value, text]) => ({ value, label: text }))]}
        onChange={value => updateFilter(key, value)} />)} />
    <FactoryDataSurface>
      {load.error ? <AsyncDataSurface error={load.error} errorTitle="Unable to load Pending Fulfilment" onRetry={refresh} /> : <>
        <FactoryTable mobileLayout="stack" loading={load.loading} rows={load.data?.items || []}
          emptyTitle={filtered || page > 0 ? "No matching orders" : "No orders awaiting fulfilment"}
          emptyDescription={filtered ? "Try a different search or filter." : undefined}
          columns={columns} />
        <AdminCursorPagination page={page + 1} hasNext={!!load.data?.has_more} loading={load.loading}
          onPrevious={() => setPage(value => Math.max(0, value - 1))} onNext={() => setPage(value => value + 1)} />
      </>}
    </FactoryDataSurface>
  </div>;
}
