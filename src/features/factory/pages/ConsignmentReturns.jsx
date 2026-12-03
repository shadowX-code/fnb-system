import { useRef, useState } from "react";
import Drawer from "../../../components/ui/Drawer.jsx";
import Field from "../../../components/forms/AdminFormField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import { AdminCursorPagination } from "../../../components/tables/AdminPagination.jsx";
import { factoryService } from "../../../services/factoryService.js";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import CustodyQuantityFields, { returnReasons, useCustodyQuantities } from "../components/CustodyQuantityFields.jsx";
import useResource from "../hooks/useAgentshipResource.js";

const states = { requested:"Requested", awaiting_return:"Approved · awaiting return", partial:"Partially received",
  completed:"Completed", rejected:"Rejected", cancelled:"Cancelled" };
const methods = { drop_off:"Warehouse drop-off", courier:"Courier return", collection:"Company collection" };
const conditions = { sellable:"Sellable",damaged:"Damaged",expired:"Expired",unsafe:"Unsafe" };
const options = rows => Object.entries(rows).map(([value,label])=>({value,label}));
const batchLabel = line => [line.label,line.batch_no].filter(Boolean).join(" · ");
function requestId(receipt,payload) {
  const key=JSON.stringify(payload);
  if (receipt.current?.key!==key) receipt.current={key,id:crypto.randomUUID()};
  return receipt.current.id;
}

export function CreateConsignmentReturn({ programme, row, close, changed }) {
  const load = useResource(() => factoryService.factoryAgentshipTrade(programme,"consignment_detail",{id:row.id}),row.id);
  const [method,setMethod] = useState("");
  const [saleId,setSaleId] = useState("");
  const [reason,setReason] = useState("unsold");
  const [notes,setNotes] = useState("");
  const [evidence,setEvidence] = useState("");
  const [status,setStatus] = useState({busy:false,error:""});
  const receipt=useRef(null);
  const allLots=load.data?.lots || [];
  const sales=(load.data?.events || []).filter(event=>event.kind==="sale" && event.status==="approved"
    && event.items?.some(line=>line.lot_id));
  const sale=sales.find(event=>event.id===saleId);
  const lots = sale ? sale.items.filter(line=>line.lot_id).map(line=>({
    ...allLots.find(lot=>lot.id===line.lot_id),id:line.lot_id,available_quantity:line.quantity,
  })) : row.status==="received" ? allLots.filter(lot=>lot.available_quantity>0) : [];
  const editor = useCustodyQuantities(load.data?.items || [],lots);
  const evidenceRequired = Boolean(saleId) || ["damaged_packaging","other"].includes(reason);
  const valid = method && editor.valid && (!evidenceRequired || evidence.trim().length>=3)
    && (reason!=="other" || notes.trim().length>=3);
  async function submit(event) {
    event.preventDefault();
    if (!valid || status.busy) return;
    setStatus({busy:true,error:""});
    try {
      const payload={id:row.id,kind:"return",method,reason_code:reason,notes,evidence,...editor.payload,
        ...(saleId && {sale_id:saleId,items:editor.batchItems})};
      const result=await factoryService.factoryAgentshipTrade(programme,"consignment_disposition_request",{...payload,request_id:requestId(receipt,payload)});
      changed(result.consignment_returns?.find(item=>item.id===result.event_id)?.reference);
    } catch (error) { setStatus({busy:false,error:error.message}); }
  }
  return <Drawer title="Request Stock Return" description={row.number} onClose={status.busy?undefined:close}
    footer={<button className="btn-primary" form="consignment-return-create" disabled={!valid || status.busy}>Request Return</button>}>
    {load.loading && <p role="status">Loading custody batches…</p>}
    {(load.error || status.error) && <p role="alert" className="text-danger">{load.error || status.error}</p>}
    {load.data && <form id="consignment-return-create" className="space-y-4" onSubmit={submit}>
      <SelectField label="Return Method" required value={method} onChange={setMethod}
        options={(load.data.return_methods || []).map(value=>({value,label:methods[value]}))} />
      {sales.length>0 && <SelectField label="Original Confirmed Sale" value={saleId} onChange={value=>{setSaleId(value);editor.setQuantity({});editor.setAdjustment({});}}
        options={[{value:"",label:row.status==="received"?"Unsold custody stock":"Select a sale"},...sales.map(event=>({
          value:event.id,label:event.sale_reference || event.sold_on || event.id,
        }))]}/>}
      {!load.data.return_methods?.length && <p className="text-text-secondary">Set up pickup or delivery in Programme Settings before requesting a return.</p>}
      <SelectField label="Reason" required value={reason} onChange={setReason} options={returnReasons}/>
      <CustodyQuantityFields editor={editor} disabled={status.busy} availability="available to return"/>
      <Field label={evidenceRequired?"Supporting Reference":"Supporting Reference (optional)"} required={evidenceRequired}>
        <input className="control w-full" minLength={3} maxLength={500} required={evidenceRequired}
          value={evidence} onChange={event=>setEvidence(event.target.value)}/></Field>
      <Field label={reason==="other"?"Notes":"Notes (optional)"} required={reason==="other"}>
        <textarea className="control w-full" maxLength={500} rows={2} required={reason==="other"}
          value={notes} onChange={event=>setNotes(event.target.value)}/></Field>
      {method==="collection" && <p className="type-caption text-text-secondary">Agree the collection details when approving the request.</p>}
      {!lots.length && <p className="text-text-secondary">No custody packs are available for return.</p>}
    </form>}
  </Drawer>;
}

function ReturnDetail({programme,row,locations,action,manage,canReceive,select,close,changed}) {
  const [notes,setNotes] = useState("");
  const [evidence,setEvidence] = useState("");
  const [condition,setCondition] = useState("");
  const [storage,setStorage] = useState(row.items?.[0]?.original_storage_id || "");
  const [method,setMethod] = useState(row.method || "");
  const [amounts,setAmounts] = useState(Object.fromEntries((row.items || []).map(item=>[item.lot_id,action==="complete"?String(item.remaining):""])));
  const [status,setStatus] = useState({busy:false,error:""});
  const request=useRef(null);
  const [receiptId,setReceiptId]=useState("");
  const creditable=(row.receipts || []).filter(receipt=>receipt.issued_statement && !receipt.credit_reference);
  const receiving = action==="receive" || action==="complete";
  const [checkedBatches,setCheckedBatches] = useState(false);
  const labels = {...actionText,receive:"Record Receipt"};
  const lines = (row.items || []).filter(line=>Number(amounts[line.lot_id])>0)
    .map(line=>({lot_id:line.lot_id,quantity:Number(amounts[line.lot_id])}));
  const valid = action && (action==="record_credit" ? receiptId && evidence.trim().length>=3
    : action==="tracking" ? evidence.trim().length>=3
    : receiving ? checkedBatches && condition && storage && evidence.trim().length>=3 && lines.length
    : notes.trim().length>=3 && (action!=="approve" || method));
  async function submit(event) {
    event.preventDefault();
    if (!valid || status.busy) return;
    setStatus({busy:true,error:""});
    try {
      const payload={
        id:row.order_id,event_id:row.id,reason:notes,method,
        ...(receiving && {evidence,condition,storage_id:storage,received_items:lines,receive_and_complete:action==="complete"}),
        ...(action==="tracking" && {tracking_reference:evidence}),
        ...(action==="record_credit" && {receipt_id:receiptId,credit_reference:evidence}),
      };
      await factoryService.factoryAgentshipTrade(programme,`consignment_return_${receiving?"receive":action}`,{...payload,request_id:requestId(request,payload)});
      changed();
    } catch (error) { setStatus({busy:false,error:error.message}); }
  }
  return <Drawer title={labels[action] || "Consignment Return"} description={[row.reference,row.number,row.agent_name].filter(Boolean).join(" · ")}
    onClose={status.busy?undefined:close} status={<StatusBadge status={row.status}>{states[row.status] || row.status}</StatusBadge>}
    footer={action && <button className="btn-primary" form="consignment-return-action" disabled={!valid || status.busy}>{labels[action]}</button>}>
    <div className="space-y-4">
      <dl className="grid gap-2 sm:grid-cols-2">
        <div><dt className="type-caption text-text-secondary">Return Method</dt><dd>{methods[row.method] || "Needs handover method"}</dd></div>
        <div><dt className="type-caption text-text-secondary">Reason</dt><dd>{row.reason || "—"}</dd></div>
        <div><dt className="type-caption text-text-secondary">Supporting Reference</dt><dd>{row.evidence || "—"}</dd></div>
        {row.sale_id && <div><dt className="type-caption text-text-secondary">Original Confirmed Sale</dt><dd>{row.sale_reference || row.sale_id}</dd></div>}
        {row.notes && <div><dt className="type-caption text-text-secondary">Notes</dt><dd>{row.notes}</dd></div>}
        {row.tracking_reference && <div><dt className="type-caption text-text-secondary">Courier Tracking</dt><dd>{row.tracking_reference}</dd></div>}
        {row.instructions && <div><dt className="type-caption text-text-secondary">Handover Instructions</dt><dd>{row.instructions}</dd></div>}
      </dl>
      <FactoryTable mobileLayout="stack" rowKey={line=>line.lot_id} rows={row.items || []} emptyTitle="No batches recorded"
        columns={[{key:"batch",label:"Product / Batch",render:batchLabel},{key:"quantity",label:"Requested",align:"right"},
          {key:"received",label:"Received",align:"right"},{key:"remaining",label:"Remaining",align:"right"}]} />
      {!!row.receipts?.length && <section className="space-y-2"><h3 className="type-section-title">Warehouse Receipts</h3>
        <ul className="space-y-2">{row.receipts.map(receipt=><li key={receipt.id}>{receipt.quantity} packs · {conditions[receipt.condition]} · {receipt.storage} · {receipt.evidence}
          {receipt.issued_statement && <p>RM {receipt.credit_amount} credit for {receipt.issued_statement} · {receipt.credit_reference || "Awaiting accounting credit"}</p>}</li>)}</ul>
      </section>}
      {status.error && <p role="alert" className="text-danger">{status.error}</p>}
      {action && <form id="consignment-return-action" className="space-y-4" onSubmit={submit}>
        {action==="approve" && !row.method && <SelectField label="Handover Method" required value={method} onChange={setMethod} options={options(methods)}/>}
        {action==="tracking" ? <Field label="Courier Tracking Reference" required>
          <input className="control w-full" minLength={3} maxLength={160} value={evidence} onChange={event=>setEvidence(event.target.value)}/>
        </Field> : action==="record_credit" ? <>
          <SelectField label="Receipt to Credit" required value={receiptId} onChange={setReceiptId}
            options={creditable.map(receipt=>({value:receipt.id,label:`${receipt.issued_statement} · RM ${receipt.credit_amount} · ${receipt.evidence}`}))}/>
          <Field label="Applied Accounting Credit Reference" required><input className="control w-full" maxLength={160}
            value={evidence} onChange={event=>setEvidence(event.target.value)}/></Field>
        </> : receiving ? <>
          <SelectField label="Condition" required value={condition} onChange={setCondition} options={options(conditions)}/>
          <SelectField label="Destination Storage" required searchable value={storage} onChange={setStorage}
            options={locations.map(location=>({value:location.id,label:location.name}))}/>
          <Field label="Physical Receipt Reference" required><input className="control w-full" required maxLength={500}
            value={evidence} onChange={event=>setEvidence(event.target.value)}/></Field>
          {(row.items || []).filter(line=>line.remaining>0).map(line=><Field label={`Packs received · ${batchLabel(line)}`} key={line.lot_id}>
            <input className="control w-full" type="number" min={0} max={line.remaining} step={1} value={amounts[line.lot_id]??""}
              onChange={event=>setAmounts({...amounts,[line.lot_id]:event.target.value})}/></Field>)}
          <label className="flex items-start gap-2 type-body-sm">
            <input type="checkbox" checked={checkedBatches} onChange={event=>setCheckedBatches(event.target.checked)}/>
            I checked the printed batch codes against the stock received.
          </label>
        </> : <Field label={action==="approve"?"Handover Instructions":"Reason"} required><textarea className="control w-full"
          value={notes} maxLength={500} required rows={2} onChange={event=>setNotes(event.target.value)}/></Field>}
      </form>}
      {!action && manage && <div className="flex flex-wrap gap-2">{returnActions(row,canReceive).map(value=>
        <button className="btn-secondary" key={value} type="button" onClick={()=>select(value)}>{labels[value]}</button>)}</div>}
    </div>
  </Drawer>;
}

function returnActions(row,canReceive) {
  const credit = row.receipts?.some(receipt=>receipt.issued_statement && !receipt.credit_reference) ? ["record_credit"] : [];
  if (row.status==="requested") return ["approve",...(canReceive && row.method==="drop_off"?["complete"]:[]),"reject","cancel"];
  if (["awaiting_return","partial"].includes(row.status)) return [...(canReceive?["receive"]:[]),...(row.method==="courier"?["tracking"]:[]),"cancel",...credit];
  return credit;
}
const actionText = {approve:"Approve Return",receive:"Receive & Inspect",complete:"Receive & Complete Return",reject:"Reject Return",cancel:"Cancel Remaining Return",record_credit:"Record Accounting Credit",tracking:"Update Tracking"};

export default function ConsignmentReturns({ programme,manage,canReceive,notify }) {
  const [status,setStatus] = useState("");
  const [cursors,setCursors] = useState([]);
  const [revision,refresh] = useState(0);
  const [selection,setSelection] = useState(null);
  const load = useResource(() => factoryService.factoryAgentshipTrade(programme,"consignment_returns_queue",{
    status,after:cursors.at(-1) || null,
  }),programme?JSON.stringify([programme,status,cursors,revision]):null);
  return <div className="space-y-4">
    <div className="max-w-72"><SelectField label="Return Status" value={status}
      options={[{value:"",label:"All"},...options(states)]} onChange={value=>{setStatus(value);setCursors([]);}} /></div>
    {load.error && <p role="alert" className="text-danger">{load.error}</p>}
    <FactoryDataSurface><FactoryTable mobileLayout="stack" loading={load.loading} rows={load.data?.items || []}
      emptyTitle="No returns in this queue" columns={[
        {key:"number",label:"Return / Consignment",render:row=><>{row.reference && <strong className="block">{row.reference}</strong>}{row.number}</>},{key:"agent_name",label:"Agent"},
        {key:"items",label:"Products / Batches",render:row=>row.items.map(item=>batchLabel(item)).join(", ")},
        {key:"method",label:"Method",render:row=>methods[row.method] || "—"},
        {key:"remaining",label:"Remaining",align:"right",render:row=>row.items.reduce((sum,item)=>sum+item.remaining,0)},
        {key:"status",label:"Status",render:row=><StatusBadge status={row.status}>{states[row.status]}</StatusBadge>},
        {key:"actions",label:"Actions",render:row=>{
          const actions = manage ? returnActions(row,canReceive).map(action=>({key:action,label:actionText[action],
            onClick:()=>setSelection({row,action})})) : [];
          return <FactoryRowActions onView={()=>setSelection({row,action:null})} primaryAction={actions[0]} secondaryActions={actions.slice(1)}/>;
        }},
      ]}/><AdminCursorPagination page={cursors.length+1} hasNext={Boolean(load.data?.next_cursor)} loading={load.loading}
        onPrevious={()=>setCursors(current=>current.slice(0,-1))}
        onNext={()=>setCursors(current=>[...current,load.data.next_cursor])}/></FactoryDataSurface>
    {selection && <ReturnDetail key={selection.row.id+":"+selection.action} programme={programme} {...selection}
      locations={load.data?.locations || []} manage={manage} canReceive={canReceive}
      select={action=>setSelection({...selection,action})} close={()=>setSelection(null)}
      changed={()=>{setSelection(null);refresh(value=>value+1);notify?.({title:"Return updated",tone:"success"});}}/>}
  </div>;
}
