import { useState } from "react";
import Field from "../../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../../components/forms/SelectField.jsx";
import { factoryService } from "../../../../services/factoryService.js";
import useResource from "../../hooks/useAgentshipResource.js";

const customCourierId = "other";
const maxCourierNameLength = 80;

export function courierSelection(shipment) {
  const id = shipment?.carrier_id || (shipment?.carrier ? customCourierId : "");
  return {
    id,
    customName: id === customCourierId ? shipment?.carrier || "" : "",
  };
}

export function courierSelectionIssue(selection) {
  if (!selection?.id) return "Select a courier.";
  if (selection.id === customCourierId && !selection.customName?.trim()) {
    return "Enter the custom courier name.";
  }
  return "";
}

export function courierPayload(selection) {
  return {
    carrier_id: selection.id,
    ...(selection.id === customCourierId && { carrier: selection.customName.trim() }),
  };
}

export default function CourierField({ value, onChange, disabled }) {
  const [revision, setRevision] = useState(0);
  const registry = useResource(() => factoryService.listCouriers(), revision);
  return <div className="space-y-3">
    <SelectField label="Courier" required searchable value={value.id}
      options={registry.data || []} onChange={id => onChange({ ...value, id })}
      disabled={disabled || registry.loading || Boolean(registry.error)}
      placeholder={registry.loading ? "Loading couriers…" : "Select courier"} searchPlaceholder="Search couriers" />
    {registry.error && <div className="flex flex-wrap items-center gap-2 type-body-sm" role="alert">
      <span className="text-danger">Could not load couriers.</span>
      <button className="btn-secondary" type="button" disabled={disabled} onClick={() => setRevision(current => current + 1)}>Retry</button>
    </div>}
    {value.id === customCourierId && <Field label="Custom Courier Name" required>
      <input className="control w-full" required maxLength={maxCourierNameLength} disabled={disabled}
        value={value.customName} onChange={event => onChange({ ...value, customName: event.target.value })} />
    </Field>}
  </div>;
}
