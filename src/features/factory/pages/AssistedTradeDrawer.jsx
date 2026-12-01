import { useRef, useState } from "react";
import Drawer from "../../../components/ui/Drawer.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import { factoryService } from "../../../services/factoryService.js";
import useResource from "../hooks/useAgentshipResource.js";
import { money } from "../utils/factoryFormatters.js";

const sources = [["phone","Phone"],["whatsapp","WhatsApp"],["email","Email"],["in_person","In person"],["other","Other"]];
const buyerFields = [["name","Buyer name"],["email","Buyer email"],["phone","Buyer phone (optional)"],["address","Delivery address"]];
export default function AssistedTradeDrawer({ programme, mode, close, completed }) {
  const [search, setSearch] = useState("");
  const [agent, setAgent] = useState("");
  const [quantities, setQuantities] = useState({});
  const [source, setSource] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const receipt = useRef(null);
  const list = useResource(() => factoryService.factoryAgentshipTrade(programme, "staff_options", { search }), JSON.stringify([programme, search]));
  const context = useResource(() => factoryService.factoryAgentshipTrade(programme, "staff_options", { agent_id: agent, mode }), agent ? JSON.stringify([programme, agent, mode]) : null);
  const consignment = mode === "consignment";
  const referral = mode === "referral";
  const title = consignment ? "Create Consignment" : "Create Order";
  const items = (context.data?.products || []).filter((item) => Number(quantities[item.sku_id]) > 0)
    .map(({ sku_id }) => ({ sku_id, quantity: Number(quantities[sku_id]) }));
  const count = items.reduce((sum, i) => sum + i.quantity, 0);
  const amount = (context.data?.products || []).reduce((sum, item) =>
    sum + Number(item.unit_price) * Number(quantities[item.sku_id] || 0), 0);
  async function submit(event) {
    event.preventDefault();
    if (!count || pending) return;
    const inputs = Object.fromEntries(new FormData(event.currentTarget));
    const data = { mode, agent_id: agent, source, items, fulfilment: inputs.fulfilment, notes: inputs.notes };
    if (referral) Object.assign(data, { referral_code: inputs.code.trim(), attribution_evidence: inputs.evidence,
      customer: Object.fromEntries(buyerFields.map(([key]) => [key, inputs[key]])) });
    const fingerprint = JSON.stringify(data);
    if (receipt.current?.fingerprint !== fingerprint) receipt.current = { fingerprint, id: crypto.randomUUID() };
    setPending(true); setError("");
    try {
      const result = await factoryService.factoryAgentshipTrade(programme, "staff_create_trade", { ...data, request_id: receipt.current.id });
      completed(result);
    } catch (cause) { setError(cause.message); setPending(false); }
  }
  return <Drawer title={title} eyebrow={consignment ? "Consignment" : referral ? "Customer Referral" : "Wholesale"} onClose={pending ? undefined : close}
    footer={<><button type="button" className="btn-secondary" disabled={pending} onClick={close}>Cancel</button>
      <button type="submit" form="assisted-trade" className="btn-primary" disabled={pending || !count || (consignment && count > context.data?.headroom)}>{title}</button></>}>
    <form id="assisted-trade" onSubmit={submit}><fieldset className="space-y-4" disabled={pending}>
      <AdminSearchField label="Find agent" placeholder="Search active agents" value={search} onChange={(v) => { setSearch(v); setAgent(""); setQuantities({}); }} />
      <SelectField label="Agent" required value={agent} disabled={list.loading} options={(list.data?.agents || []).map((a) => ({ value: a.id, label: a.name }))}
        onChange={(v) => { setAgent(v); setQuantities({}); setError(""); }} />
      {context.loading && <p role="status">Loading eligible products…</p>}
      {context.data && <>
        <p className="type-body-sm">Rank · {context.data.rank || "Unavailable"}</p>
        {consignment && <dl className="grid grid-cols-2 gap-3">{[["Approval",context.data.approval],["Approved limit",context.data.limit],
          ["Current exposure",context.data.exposure],["Available headroom",context.data.headroom]].map(([name,v]) =>
          <div key={name}><dt className="type-caption">{name}</dt><dd className="font-semibold">{typeof v === "number" ? v + " packs" : v}</dd></div>)}</dl>}
        <h3 className="type-heading-sm">Eligible products</h3>
        {context.data.products.map((item) => <Field key={item.sku_id} label={item.name + " · " + item.code} helper={money(item.unit_price) + " per sale unit"}>
          <input aria-label={item.name + " quantity"} type="number" className="control w-full" min="0" max="100000" step="1" placeholder="Quantity"
            value={quantities[item.sku_id] ?? ""} onChange={(e) => setQuantities({ ...quantities, [item.sku_id]: e.target.value })} /></Field>)}
        {count > 0 && <p className="type-body-sm font-semibold">{count} sale units · {consignment ? "Stock value" : "Order value"} {money(amount)}</p>}
        {consignment && count > context.data.headroom && <p role="alert" className="text-danger">Requested quantity exceeds available headroom.</p>}
        {!context.data.products.length && <p>No eligible products for this agent and channel.</p>}
      </>}
      <SelectField label="Order source" required value={source} options={sources.map(([value,label]) => ({ value,label }))} onChange={setSource} />
      {referral && <>
        <Field label="Buyer-provided referral code"><input name="code" className="control w-full" required maxLength={32} /></Field>
        <Field label="Attribution evidence"><textarea name="evidence" className="control w-full" required maxLength={1000} /></Field>
        {buyerFields.map(([key,label]) => <Field key={key} label={label}><input className="control w-full" name={key} type={key === "email" ? "email" : "text"} required={key !== "phone"} /></Field>)}
      </>}
      <Field label="Fulfilment details"><textarea name="fulfilment" className="control w-full" required maxLength={1000} /></Field>
      <Field label="Notes (optional)"><textarea name="notes" className="control w-full" maxLength={1000} /></Field>
      {(error || context.error || list.error) && <p role="alert" className="text-danger">{error || context.error || list.error}</p>}
    </fieldset></form>
  </Drawer>;
}
