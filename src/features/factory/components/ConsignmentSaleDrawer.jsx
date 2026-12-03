import { useRef, useState } from "react";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import { operationalDateKey } from "../../../lib/dateTime.js";
import { factoryService } from "../../../services/factoryService.js";
import CustodyQuantityFields, { useCustodyQuantities } from "./CustodyQuantityFields.jsx";
import useResource from "../hooks/useAgentshipResource.js";

const money = new Intl.NumberFormat("en-MY", {style:"currency",currency:"MYR"});
const formId = "consignment-sale";

export default function ConsignmentSaleDrawer({ programme, agent, order, close, completed }) {
  const [orderId, setOrderId] = useState(order?.id || "");
  const [search, setSearch] = useState("");
  const lookup = search.trim().slice(0,120);
  const [attempt, retry] = useState(0);
  const list = useResource(() => factoryService.factoryAgentshipTrade(programme,"consignment_list",{
    agent_id:agent.id,queue:"record_sales",limit:50,...(lookup && { search:lookup }),
  }), order ? null : JSON.stringify([programme,agent.id,lookup,attempt]));
  const options = (list.data?.items || []).map(row => ({ value:row.id,label:row.number }));
  const detail = useResource(() => factoryService.factoryAgentshipTrade(programme,"consignment_detail",{ id:orderId }),
    orderId ? JSON.stringify([programme,orderId,attempt]) : null);
  const record = detail.data?.agent_id === agent.id && detail.data?.status === "received" ? detail.data : null;
  const lots = (record?.lots || []).filter(lot => Number(lot.available_quantity)>0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const request = useRef(null);
  const latestRequest = useRef(false);

  async function save(evidence) {
    if (latestRequest.current) return;
    const payload = { id:record.id,agent_id:agent.id,...evidence };
    const fingerprint = JSON.stringify(payload);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint,id:crypto.randomUUID() };
    latestRequest.current = true;
    setBusy(true); setError("");
    try {
      const response = await factoryService.factoryAgentshipTrade(programme,"consignment_sale_record",
        { ...payload,request_id:request.current.id });
      completed(response);
    } catch (cause) {
      setError(cause.message);
    } finally {
      latestRequest.current = false;
      setBusy(false);
    }
  }

  return <Drawer title="Record Sales" description={agent.name} width="md"
    onClose={busy ? undefined : close} closeOnOverlay={!busy} closeOnEscape={!busy}
    footer={<>
      <button type="button" className="btn-secondary" onClick={close} disabled={Boolean(busy)}>Cancel</button>
      {lots.length>0 && <button type="submit" form={formId} className="btn-primary" disabled={busy}>
        {busy ? "Recording…" : "Record Sales"}
      </button>}
    </>}>
    <div className="space-y-4">
      {!order && <div className="grid gap-3">
        <SelectField label="Consignment" placeholder="Choose a received consignment" value={orderId}
          searchable searchPlaceholder="Search reference…" onSearchChange={setSearch}
          emptyText={list.loading ? "Loading consignments…" : "No eligible consignments found"}
          options={options.some(option => option.value===orderId) || !detail.data || lookup
            ? options : [{ value:orderId,label:detail.data.number },...options]}
          disabled={Boolean(busy)} onChange={value => { setOrderId(value); setError(""); }} />
        {list.data?.next_cursor && <p className="type-caption text-text-secondary">Search by reference to find other received consignments.</p>}
      </div>}
      {order && <p className="type-body-sm font-semibold">{order.number}</p>}
      {(list.loading || detail.loading) && <p role="status" className="type-body-sm">Loading available batches…</p>}
      {(list.error || detail.error) && <div role="alert" className="space-y-2 type-body-sm text-danger">
        <p>{list.error || detail.error}</p><button className="btn-secondary" type="button" onClick={() => retry(value => value+1)}>Retry</button>
      </div>}
      {!list.loading && !list.error && !orderId && options.length===0 && <p className="type-body-sm text-text-secondary">
        {search.trim() ? "No matching consignments with available stock." : "This Agent has no received consignments with stock available."}
      </p>}
      {orderId && detail.data && lots.length===0 && <p className="type-body-sm text-text-secondary">This consignment has no stock available to report.</p>}
      {lots.length>0 && <SaleForm key={record.id} record={record} lots={lots} receivedAt={record.received_at} busy={Boolean(busy)} save={save} />}
      {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
    </div>
  </Drawer>;
}

function SaleForm({ record, lots, receivedAt, busy, save }) {
  const today = operationalDateKey(new Date());
  const firstSaleDay = operationalDateKey(receivedAt);
  const [day,setDay] = useState(today);
  const [invalidDate,setInvalidDate] = useState(false);
  const [error,setError] = useState("");
  const editor = useCustodyQuantities(record.items || [], lots.filter(lot=>lot.expiry_date && lot.expiry_date>=day));
  const cost = editor.requested.reduce((sum,{product,requested})=>sum+Math.round(Number(product.unit_price)*100)*requested,0);
  const margin = editor.requested.every(({product})=>product.price_snapshot?.reference_price != null)
    ? editor.requested.reduce((sum,{product,requested})=>sum+Math.round(Number(product.price_snapshot.reference_price)*100)*requested,0)-cost : null;

  function submit(event) {
    event.preventDefault();
    if (invalidDate || !day || day<firstSaleDay || day>today) {
      setError("Enter a sale date between receipt and today in Malaysia."); return;
    }
    if (!editor.valid) { setError("Enter valid product and batch quantities."); return; }
    setError("");
    const reference = new FormData(event.currentTarget).get("external_reference").trim();
    void save({sold_on:day,external_reference:reference,...editor.payload});
  }

  return <form id={formId} className="space-y-4" onSubmit={submit}>
    <DatePickerField label="Sale date" required value={day} minDate={firstSaleDay} maxDate={today} disabled={busy}
      onInvalidInput={()=>setInvalidDate(true)} onChange={value=>{setDay(value);setInvalidDate(false);}}/>
    <CustodyQuantityFields editor={editor} disabled={busy} availability="available to sell"/>
    {!editor.lines.length && <p className="type-body-sm text-text-secondary">No stock is eligible on this sale date.</p>}
    <Field label="External receipt reference (optional)"><input name="external_reference" className="control w-full"
      minLength={3} maxLength={160} disabled={busy}/></Field>
    {editor.requested.length>0 && <dl className="grid grid-cols-2 gap-2 border-t border-border pt-3">
      <div><dt className="type-caption">Consignment amount</dt><dd className="type-heading-sm">{money.format(cost/100)}</dd></div>
      <div><dt className="type-caption">Estimated sales margin</dt><dd className="type-heading-sm">
        {margin==null?"Reference price unavailable":money.format(margin/100)}</dd></div>
      <p className="col-span-2 type-caption text-text-secondary">Margin uses the saved retail reference price and excludes other costs.</p>
    </dl>}
    {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
  </form>;
}
