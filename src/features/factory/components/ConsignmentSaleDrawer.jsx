import { useRef, useState } from "react";
import DatePickerField from "../../../components/forms/DatePickerField.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import { operationalDateKey } from "../../../lib/dateTime.js";
import { factoryService } from "../../../services/factoryService.js";
import useResource from "../hooks/useAgentshipResource.js";

const formId = "consignment-sale";
const newLine = lotId => ({ key:crypto.randomUUID(), lotId, quantity:"" });

export default function ConsignmentSaleDrawer({ programme, agent, order, canConfirm, close, completed }) {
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
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  const request = useRef(null);
  const latestRequest = useRef(false);

  async function save(evidence, confirm) {
    if (latestRequest.current || (confirm && !canConfirm)) return;
    const payload = { id:record.id,agent_id:agent.id,...evidence,confirm };
    const fingerprint = JSON.stringify(payload);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint,id:crypto.randomUUID() };
    latestRequest.current = true;
    setBusy(confirm ? "confirm" : "record"); setError("");
    try {
      const response = await factoryService.factoryAgentshipTrade(programme,"consignment_sale_record",
        { ...payload,request_id:request.current.id });
      completed(response,confirm);
    } catch (cause) {
      setError(cause.message);
    } finally {
      latestRequest.current = false;
      setBusy("");
    }
  }

  return <Drawer title="Record Sales" description={agent.name} width="md"
    onClose={busy ? undefined : close} closeOnOverlay={!busy} closeOnEscape={!busy}
    footer={<>
      <button type="button" className="btn-secondary" onClick={close} disabled={Boolean(busy)}>Cancel</button>
      {lots.length>0 && <>
        <button type="submit" form={formId} className={canConfirm ? "btn-secondary" : "btn-primary"}
          value="record" disabled={Boolean(busy)}>{busy === "record" ? "Recording…" : "Record Sales"}</button>
        {canConfirm && <button type="submit" form={formId} className="btn-primary" value="confirm" disabled={Boolean(busy)}>
          {busy === "confirm" ? "Confirming…" : "Record & Confirm"}
        </button>}
      </>}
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
      {lots.length>0 && <SaleForm key={record.id} lots={lots} receivedAt={record.received_at} busy={Boolean(busy)} save={save} />}
      {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
    </div>
  </Drawer>;
}

function SaleForm({ lots, receivedAt, busy, save }) {
  const today = operationalDateKey(new Date());
  const firstSaleDay = operationalDateKey(receivedAt);
  const [day,setDay] = useState(today);
  const [reference,setReference] = useState("");
  const [lines,setLines] = useState(() => [newLine(lots[0].id)]);
  const [dateInputInvalid,setDateInputInvalid] = useState(false);
  const [error,setError] = useState("");
  const nextLot = lots.find(lot => !lines.some(line => line.lotId===lot.id));
  const update = (id,next) => setLines(rows => rows.map(row => row.lotId===id ? { ...row,...next } : row));

  function submit(event) {
    event.preventDefault();
    const items = lines.map(line => ({ lot_id:line.lotId,quantity:Number(line.quantity) }));
    if (dateInputInvalid || !day || day<firstSaleDay || day>today) {
      setError("Enter a sale date between receipt and today in Malaysia."); return;
    }
    if (reference.trim().length<3) {
      setError("Enter the receipt or sales summary reference."); return;
    }
    setError("");
    void save({ sold_on:day,sale_reference:reference.trim(),items },event.nativeEvent.submitter?.value === "confirm");
  }

  return <form id={formId} className="space-y-4" onSubmit={submit}>
    <DatePickerField label="Sale date" required value={day} minDate={firstSaleDay} disabled={busy}
      onInvalidInput={() => setDateInputInvalid(true)} onChange={value => { setDay(value); setDateInputInvalid(false); }} />
    <Field label="Receipt or sales summary reference" required>
      <input className="control w-full" required minLength={3} maxLength={160} value={reference} disabled={busy}
        onChange={event => setReference(event.target.value)} />
    </Field>
    <div className="space-y-3 border-t border-border pt-3">
      <h3 className="type-heading-sm">Batch quantities</h3>
      {lines.map((line,index) => {
        const lot = lots.find(item => item.id===line.lotId);
        const options = lots.filter(item => item.id===line.lotId || !lines.some(row => row.lotId===item.id))
          .map(item => ({ value:item.id,label:[item.label || "Product",item.batch_no,
            item.expiry_date && `Expires ${item.expiry_date}`,`${item.available_quantity} available`].filter(Boolean).join(" · ") }));
        return <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_7rem_auto]" key={line.key}>
          <SelectField label={`Batch ${index+1}`} value={line.lotId} options={options} disabled={busy}
            searchable onChange={lotId => update(line.lotId,{lotId,quantity:""})} />
          <Field label="Packs" required><input className="control w-full" type="number" required step="1" min={1}
            max={lot.available_quantity} value={line.quantity} disabled={busy}
            onChange={event => update(line.lotId,{quantity:event.target.value})} /></Field>
          {lines.length>1 && <button type="button" className="btn-secondary" disabled={busy}
            aria-label={`Remove batch ${index+1}`} onClick={() => setLines(rows => rows.filter(row => row.lotId!==line.lotId))}>Remove</button>}
        </div>;
      })}
      {nextLot && lines.length<50 && <button type="button" className="btn-secondary" disabled={busy}
        onClick={() => setLines(rows => [...rows,newLine(nextLot.id)])}>Add Batch</button>}
    </div>
    {error && <p role="alert" className="type-body-sm text-danger">{error}</p>}
  </form>;
}
