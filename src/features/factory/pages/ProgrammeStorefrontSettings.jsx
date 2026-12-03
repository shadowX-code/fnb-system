import { useState } from "react";
import AdminSettingsSection, { AdminDetailGrid } from "../../../components/layout/AdminSettingsSection.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import { factoryService } from "../../../services/factoryService.js";
import useResource from "../hooks/useAgentshipResource.js";
import { salesChannels } from "../utils/agentshipLabels.js";

const commonChecks = [
  ["retail_customer", "Active retail customer"],
  ["policy", "Effective published policy"],
  ["products", "Eligible products and prices"],
  ["delivery_or_pickup", "Delivery or Self Pickup"],
];

const blockers = {
  retail_customer: "Active retail customer required",
  policy: "Effective published policy required",
  products: "Eligible retail products and prices required",
  delivery_or_pickup: "Delivery or Self Pickup required",
  online_payment: "Online payment unavailable for this channel",
};

function Readiness({ ready, reason }) {
  return <StatusBadge status={ready ? "approved" : "pending"}>{ready ? "Ready" : reason || "Required"}</StatusBadge>;
}

function RetailCustomerDrawer({ programme, current, close, saved }) {
  const currentOption = current.customer_id && {
    value: current.customer_id,
    label: [current.customer_name, current.customer_code].filter(Boolean).join(" · "),
  };
  const [selected, setSelected] = useState(currentOption);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = useResource(() => factoryService.readFactoryAgents({ programme, customerSearch: search }),
    JSON.stringify([programme, search]));
  const options = (matches.data?.customers || []).map(customer => ({
    value: customer.id,
    label: [customer.name, customer.code].filter(Boolean).join(" · "),
  }));
  if (!search && selected && !options.some(option => option.value === selected.value)) options.unshift(selected);

  async function save(event) {
    event.preventDefault();
    if (!selected || busy) return;
    setBusy(true);
    setError("");
    try {
      await factoryService.factoryAgentshipEarnings(programme, "referral_settings", { customer_id: selected.value });
      saved();
    } catch (cause) {
      setError(cause.message);
      setBusy(false);
    }
  }

  return <Drawer width="md" title="Public Shop Checkout" onClose={busy ? undefined : close}
    footer={<button form="agentship-storefront" type="submit" className="btn-primary"
      disabled={busy || !selected || selected.value === current.customer_id}>Save</button>}>
    <form id="agentship-storefront" className="space-y-3" onSubmit={save}>
      <p className="type-body-sm text-text-secondary">{salesChannels.direct} and {salesChannels.referral} use the same Factory retail customer.</p>
      <SelectField label="Factory retail customer" required searchable searchPlaceholder="Search customer name or code"
        emptyText={matches.loading ? "Searching…" : "No matching active customers"} onSearchChange={setSearch}
        value={selected?.value || ""} options={options}
        onChange={value => setSelected(options.find(option => option.value === value))} disabled={busy} />
      {(error || matches.error) && <p role="alert" className="type-body-sm text-danger">{error || matches.error}</p>}
    </form>
  </Drawer>;
}

export default function ProgrammeStorefrontSettings({ programme, manage }) {
  const [editing, setEditing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { data, error, loading } = useResource(() => factoryService.readAgentshipStorefront(programme),
    JSON.stringify([programme, attempt]));
  const reload = () => setAttempt(current => current + 1);
  return <AdminSettingsSection title="Public Shop Checkout"
    action={manage && data && <button className="btn-secondary" type="button" onClick={() => setEditing(true)}>Edit</button>}>
    {loading && <p role="status" className="type-body-sm text-text-secondary">Checking storefront readiness…</p>}
    {error && <div role="alert" className="flex flex-wrap items-center gap-2 type-body-sm">
      <span className="text-danger">Couldn’t load storefront readiness.</span>
      <button className="btn-secondary" type="button" onClick={reload}>Retry</button>
    </div>}
    {data && <AdminDetailGrid items={[
      ["Factory retail customer", data.customer_name ? [data.customer_name, data.customer_code].filter(Boolean).join(" · ") : "Unlinked"],
      ...["direct", "referral"].map((key) => {
        const channel = data.channels[key];
        return [salesChannels[key], <Readiness ready={channel.available} reason={blockers[channel.blocker]} />];
      }),
      ...commonChecks.map(([key, label]) => [label, <Readiness ready={data.checks[key]} />]),
    ]} />}
    {editing && data && <RetailCustomerDrawer programme={programme} current={data}
      close={() => setEditing(false)} saved={() => { setEditing(false); reload(); }} />}
  </AdminSettingsSection>;
}
