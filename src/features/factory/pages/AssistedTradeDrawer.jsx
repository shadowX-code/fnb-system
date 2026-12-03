import { useRef, useState } from "react";
import { displayAgentshipError, salesModes } from "../utils/agentshipLabels.js";
import Drawer from "../../../components/ui/Drawer.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import { factoryService } from "../../../services/factoryService.js";
import useResource from "../hooks/useAgentshipResource.js";
import { money } from "../utils/factoryFormatters.js";
import TradeLineItems, { validQuantity } from "./TradeLineItems.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import TradeAddressFields, { emptyTradeAddress, validTradeAddress } from "../components/TradeAddressFields.jsx";

const sources = [["phone","Phone"],["whatsapp","WhatsApp"],["email","Email"],["in_person","In person"],["other","Other"]];
const noPolicy = "No published policy is currently effective. Product selection is unavailable.";

function catalogueMessage(list, agent, context, consignment, search) {
  if (context.data?.state === "no_effective_policy" || list.data?.policy_available === false) return noPolicy;
  if (!agent) {
    if (list.error) return list.error;
    if (list.loading) return "Loading programme and agent options…";
    if (!search && !list.data?.agents.length) return "No active agents are available in this programme.";
    return "Select an agent to see eligible products and rank pricing.";
  }
  if (context.loading) return "Loading eligible products and rank pricing…";
  if (context.error) return context.error;
  if (context.data?.state === "payment_unavailable") return context.data.message;
  if (context.data?.state === "membership_required") return "An active membership and current agreement acceptance are required.";
  if (consignment && context.data?.limit === 0) return context.data.approval !== "approved"
    ? "Consignment approval is required for this agent." : "This agent has no approved consignment allowance.";
  if (!context.data?.products?.length) return "No eligible products for this agent and channel.";
  return "";
}

function Summary({ values }) {
  return <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">{values.map(([label, value]) =>
    <div key={label}><dt className="type-caption text-text-secondary">{label}</dt><dd className="type-body-sm font-semibold tabular-nums">{value}</dd></div>)}</dl>;
}

function TradeCapacity({ policy, count, remaining }) {
  const limit = Number(policy?.limit) || 0;
  const exposure = Number(policy?.exposure) || 0;
  return <DashboardSection title="Consignment capacity" contentClassName="space-y-3">
    <StatusBadge status={policy?.approval || "pending"}>{policy?.approval === "approved" ? "Approved" : "Approval required"}</StatusBadge>
    <Summary values={[["Approved limit",limit + " packs"],["Current exposure",exposure + " packs"],
      ["Available headroom",(policy?.headroom ?? 0) + " packs"],["Requested quantity",count + " packs"],
      ["Remaining headroom",Math.max(0, remaining || 0) + " packs"]]} />
    {limit > 0 && <div className="space-y-1">
      <progress className="block h-2 w-full accent-[var(--theme-primary)]" aria-label="Consignment capacity after this request"
        max={limit} value={Math.min(exposure + count,limit)} />
      <p className="type-caption text-text-secondary">{exposure + count} of {limit} packs after this request</p>
    </div>}
  </DashboardSection>;
}

export default function AssistedTradeDrawer({ programme, mode, close, completed }) {
  const [search, setSearch] = useState("");
  const [agent, setAgent] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [source, setSource] = useState("");
  const [method, setMethod] = useState(mode === "dropshipping" ? "delivery" : "");
  const [address, setAddress] = useState(emptyTradeAddress);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const receipt = useRef(null);
  const agentId = agent?.id;
  const list = useResource(() => factoryService.factoryAgentshipTrade(programme, "staff_options", { search }), JSON.stringify([programme, search, attempt]));
  const context = useResource(() => factoryService.factoryAgentshipTrade(programme, "staff_options", { agent_id: agentId, mode }),
    agentId ? JSON.stringify([programme, agentId, mode, attempt]) : null);
  const policy = context.data;
  const consignment = mode === "consignment";
  const dropshipping = mode === "dropshipping";
  const [paymentChoice, setPaymentChoice] = useState("");
  const paymentMethods = policy?.payment_methods || [];
  const paymentMethod = paymentMethods.includes(paymentChoice) ? paymentChoice : (paymentMethods.length === 1 ? paymentMethods[0] : "");
  const referral = mode === "referral";
  const [affiliateCode, setAffiliateCode] = useState("");
  const fulfilmentRead = useResource(() => factoryService.factoryAgentshipTrade(programme, "trade_fulfilment_options", { mode }),
    JSON.stringify([programme, mode, attempt]));
  const delivery = fulfilmentRead.data?.delivery;
  const pickup = fulfilmentRead.data?.pickup;
  const validMethod = method === "delivery" && delivery || method === "pickup" && pickup;
  const title = consignment ? "Create Consignment" : "Create Order";
  const products = policy?.products || [];
  const message = catalogueMessage(list, agent, context, consignment, search);
  const rows = products.filter((p) => Object.hasOwn(quantities, p.sku_id)).map((p) => {
    const quantity = quantities[p.sku_id];
    return { ...p, quantity, cents: validQuantity(quantity) ? Math.round(Number(p.unit_price) * 100) * Number(quantity) : null };
  });
  const invalid = rows.some((p) => p.cents == null);
  const count = rows.reduce((sum, p) => sum + (validQuantity(p.quantity) ? Number(p.quantity) : 0), 0);
  const cents = rows.reduce((sum, p) => sum + (p.cents ?? 0), 0);
  const remaining = policy?.headroom - count;
  const minimum = dropshipping ? policy?.minimum_dropshipping_packs : policy?.minimum_wholesale_packs;
  let validation = "";
  if (invalid) validation = "Enter a whole quantity from 1 to 100,000 for each product.";
  else if (consignment && remaining < 0) validation = "Requested quantity exceeds available headroom.";
  else if (consignment && !policy?.headroom && policy?.limit > 0) validation = "No consignment headroom is available.";
  else if ((mode === "wholesale" || dropshipping) && rows.length && count < minimum) validation = `Add ${minimum - count} more packs to meet the order minimum.`;
  const addressReady = method !== "delivery" || validTradeAddress(address);
  const fulfilment = method === "pickup" ? { method } : { method,
    address: Object.fromEntries(Object.entries(address).map(([key, value]) => [key, value.trim()])),
  };
  const items = rows.map(p => ({ sku_id: p.sku_id, quantity: Number(p.quantity) }));
  const intent = { mode, agent_id: agentId, items, fulfilment,
    ...(referral && { referral_code: affiliateCode.trim() }),
    ...(dropshipping && { payment_method: paymentMethod }),
  };
  const quoteKey = !message && !validation && rows.length > 0 && validMethod && addressReady
    && (!dropshipping || paymentMethod) && (!referral || affiliateCode.trim())
    ? JSON.stringify([programme, intent, attempt]) : null;
  const quote = useResource(() => factoryService.factoryAgentshipTrade(programme, "staff_checkout_quote", intent), quoteKey);
  const fee = quote.data?.fulfilment?.delivery_fee ?? null;
  const subtotal = quote.data?.product_subtotal ?? quote.data?.amount ?? cents / 100;
  const canSubmit = !pending && !!quote.data?.token && Boolean(source);
  async function submit(event) {
    event.preventDefault();
    if (!canSubmit) return;
    const inputs = Object.fromEntries(new FormData(event.currentTarget));
    const data = { ...intent, source, notes: inputs.notes, quote_token: quote.data.token };
    if (referral) Object.assign(data, { attribution_evidence: inputs.evidence,
      customer: { name: inputs.name, email: inputs.email, phone: inputs.phone } });
    const fingerprint = JSON.stringify(data);
    if (receipt.current?.fingerprint !== fingerprint) receipt.current = { fingerprint, id: crypto.randomUUID() };
    setPending(true); setError("");
    try {
      const result = await factoryService.factoryAgentshipTrade(programme, "staff_create_trade", { ...data, request_id: receipt.current.id });
      completed(result);
    } catch (cause) {
      setError(displayAgentshipError(cause.message));
      if (cause.code === "PT409" || /review.*before submitting|latest checkout quote/i.test(cause.message)) setAttempt(n => n + 1);
      setPending(false);
    }
  }
  return <Drawer title={title} width="xl" eyebrow={salesModes[mode]} onClose={pending ? undefined : close}
    footer={<><button type="button" className="btn-secondary" disabled={pending} onClick={close}>Cancel</button>
      <button type="submit" form="assisted-trade" className="btn-primary" disabled={!canSubmit}>{title}</button></>}>
    <form id="assisted-trade" onSubmit={submit}><fieldset className="space-y-4" disabled={pending}>
      <DashboardSection title="Agent & pricing" contentClassName="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Agent" required searchable searchPlaceholder="Search active agents" onSearchChange={setSearch}
          placeholder={agent?.name || "Select an agent"} value={agentId || ""} disabled={pending}
          emptyText={list.loading ? "Searching…" : list.error || "No matching active agents"}
          options={(list.data?.agents || []).map((a) => ({ value: a.id, label: a.name }))}
          onChange={(id) => {
            if (id === agentId) return;
            setAgent(list.data.agents.find((a) => a.id === id)); setQuantities({}); setAddress(emptyTradeAddress); setError("");
          }} />
        <SelectField label="Order source" required value={source} options={sources.map(([value,label]) => ({ value,label }))} onChange={setSource} />
      </div>
      {policy?.state === "ready" && <Summary values={[["Applicable rank",policy.rank],["Pricing policy",`Version ${policy.policy_version}`],
        ...((mode === "wholesale" || dropshipping) ? [["Minimum order",minimum + " packs"]] : [])]} />}
      </DashboardSection>
      {consignment && agentId && policy && <TradeCapacity policy={policy} count={count} remaining={remaining} />}
      <TradeLineItems title={consignment ? "Consignment Items" : "Order Items"} products={products} rows={rows}
        quantities={quantities} update={setQuantities} message={message} pending={pending}
        error={Boolean(context.error || (!agent && list.error))} retry={() => setAttempt((n) => n+1)} />
      {validation && <p role="status" className="type-body-sm text-danger">{validation}</p>}
      {referral && <DashboardSection title="Affiliate & buyer details" contentClassName="grid gap-3 sm:grid-cols-2">
        <Field label="Buyer-provided affiliate code"><input name="code" className="control w-full" required maxLength={32} value={affiliateCode}
          onChange={event => setAffiliateCode(event.target.value)} /></Field>
        <Field label="Attribution evidence"><input name="evidence" className="control w-full" required maxLength={1000} /></Field>
        <Field label="Buyer name"><input name="name" className="control w-full" required maxLength={120} /></Field>
        <Field label="Buyer email"><input name="email" type="email" className="control w-full" required maxLength={254} /></Field>
        <Field label="Buyer phone (optional)"><input name="phone" type="tel" className="control w-full" maxLength={32} /></Field>
      </DashboardSection>}
      <DashboardSection title="Shipping & Collection" contentClassName="space-y-3">
        <>{fulfilmentRead.loading && <p role="status">Loading fulfilment methods…</p>}
            {fulfilmentRead.error && <p role="alert" className="text-danger">{fulfilmentRead.error}</p>}
            {fulfilmentRead.data && !delivery && !pickup && <p role="status">Configure Shipping & Delivery in Programme Settings before creating a transaction.</p>}
            {!dropshipping && (delivery || pickup) && <SelectField label="Delivery Method" required placeholder="Choose a method" value={method} onChange={setMethod}
              options={[...(delivery ? [{ value:"delivery",label:"Delivery" }] : []), ...(pickup ? [{ value:"pickup",label:"Self Pickup" }] : [])]} />}
            {method === "pickup" && pickup && <Summary values={[[pickup.name, pickup.address], ["Collection hours", pickup.hours], ["Contact", pickup.contact],
              ...(pickup.instructions ? [["Instructions", pickup.instructions]] : [])]} />}
            {method === "delivery" && delivery && <>
              <TradeAddressFields key={agentId || "unselected"} address={address} onChange={setAddress}
                savedAddresses={dropshipping || referral ? [] : policy?.addresses || []} disabled={pending} />
              {!addressReady && <p className="type-caption text-text-secondary">Complete the recipient, address and postcode to continue.</p>}
            </>}
          </>
        {dropshipping && !delivery && <p role="status">Dropshipping requires enabled delivery.</p>}
        {dropshipping && policy?.state === "ready" && (paymentMethods.length ? <SelectField label="Agent payment method" required
          value={paymentMethod} placeholder="Choose a payment method" onChange={setPaymentChoice}
          options={paymentMethods.map((value) => ({ value, label: value === "online" ? "Online payment" : "Bank transfer" }))} />
          : <p role="status">Configure a payment method for this programme before creating a Dropshipping order.</p>)}
        <Field label="Notes (optional)"><textarea name="notes" className="control w-full" maxLength={1000} /></Field>
      </DashboardSection>
      {policy?.state === "ready" && <DashboardSection title={consignment ? "Stock request summary" : "Financial summary"} contentClassName="space-y-3">
        {!consignment && <div>
          <p className="type-caption text-text-secondary">Total payable</p>
          <p className="type-section-title font-bold tabular-nums">{invalid || !rows.length ? "—" :
            !method ? "Choose a delivery method" : fee == null ? "Awaiting shipping quote" : money(subtotal + fee)}</p>
        </div>}
        <Summary values={[
          ["Requested quantity",invalid ? "—" : count + " packs"],
          [consignment ? "Requested stock value" : "Product subtotal",invalid ? "—" : money(subtotal)],
          ...(method ? [["Delivery fee",fee == null ? "Awaiting quotation" : money(fee)]] : []),
        ]} />
        {quote.loading && <p role="status">Calculating shipping…</p>}
        {quote.error && <p role="alert" className="text-danger">{quote.error}</p>}
        {consignment && <p className="type-caption text-text-secondary">No payment is due on requested stock. Confirmed sales are paid through settlement statements.</p>}
      </DashboardSection>}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </fieldset></form>
  </Drawer>;
}
