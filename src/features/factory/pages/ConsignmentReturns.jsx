import { Box, CheckCircle2, ClipboardList, PackageCheck, Truck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import AdminFilterToolbar, { allFilterOption } from "../../../components/layout/AdminFilterToolbar.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import AdminSummaryGrid from "../../../components/ui/AdminSummaryGrid.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import { AdminDetailGrid } from "../../../components/layout/AdminSettingsSection.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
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

const states = { requested:"Requested", awaiting_return:"Awaiting Return", partial:"Partially Received",
  completed:"Completed", rejected:"Rejected", cancelled:"Cancelled" };
const methods = { drop_off:"Warehouse drop-off", courier:"Courier return", collection:"Company collection" };
const conditions = { sellable:"Sellable",damaged:"Damaged",expired:"Expired",unsafe:"Unsafe" };
const options = rows => Object.entries(rows).map(([value,label])=>({value,label}));
const batchLabel = line => [line.label,line.batch_no].filter(Boolean).join(" · ");
const returnCards = [
  { key:"requested",icon:ClipboardList,tone:"warning" },
  { key:"awaiting_return",icon:Truck,tone:"info" },
  { key:"partial",icon:Box,tone:"info" },
  { key:"completed",icon:CheckCircle2,tone:"success" },
];
const returnTones = { requested:"warning",awaiting_return:"info",partial:"warning",completed:"success",rejected:"danger",cancelled:"neutral" };
const date = value => value ? formatOperationalMoment(value) : "—";
const total = (rows,key) => rows.reduce((sum,line)=>sum+Number(line[key] || 0),0);
function groupProducts(items) {
  const groups=new Map();
  for (const line of items) {
    const key=line.sku_id || line.sku_code || line.label;
    const group=groups.get(key) || [];
    group.push(line);
    groups.set(key,group);
  }
  return [...groups.values()];
}
function ReturnBadge({state}) {
  return <StatusBadge status={state} tone={returnTones[state]}>{states[state] || state}</StatusBadge>;
}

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

function ReturnDetail({programme,row,locations,action,manage,canReceive,canVerify,select,close,changed}) {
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
  const availableActions = returnActions(row,manage,canReceive,canVerify);
  const primary = availableActions.find(key=>!["reject","cancel"].includes(key));
  const otherActions = availableActions.filter(key=>key!==primary).map(key=>({
    key,label:actionText[key],onClick:()=>select(key),destructive:["reject","cancel"].includes(key),
  }));
  const groups=groupProducts(row.items || []);
  const stages=["requested","awaiting_return","partial","completed"];
  const activeStage=stages.indexOf(row.status);
  const history=[
    [row.created_at,"Return requested",row.requested_by],
    [row.approved_at,"Return approved",row.approved_by],
    ...(row.receipts || []).map(receipt=>[receipt.at,`${receipt.quantity} packs received · ${conditions[receipt.condition]}`,receipt.received_by]),
    ...(["rejected","cancelled","completed"].includes(row.status)?[[row.reviewed_at,states[row.status],row.reviewed_by]]:[]),
  ].filter(([time])=>time).sort(([a],[b])=>Date.parse(a)-Date.parse(b));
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
    onClose={status.busy?undefined:close} status={<ReturnBadge state={row.status}/>}
    footer={action ? <>
      <button className="btn-secondary" type="button" disabled={status.busy} onClick={()=>select(null)}>Back</button>
      <button className="btn-primary" form="consignment-return-action" disabled={!valid || status.busy}>{labels[action]}</button>
    </> : <>
      <button className="btn-secondary" type="button" onClick={close}>Close</button>
      <FactoryRowActions primaryAction={primary?{label:actionText[primary],onClick:()=>select(primary)}:null}
        secondaryActions={otherActions}/>
    </>}>
    <div className="space-y-4">
      <DashboardSection title="Return Progress" density="compact" presentation="inline">
        {activeStage>=0 ? <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Return progress">
          {stages.map((step,index)=><li key={step} aria-current={index===activeStage?"step":undefined}>
            <StatusBadge tone={index===activeStage?"info":index<activeStage?"success":"neutral"}>{step==="partial"?"Receive & Inspect":states[step]}</StatusBadge>
          </li>)}
        </ol> : <ReturnBadge state={row.status}/>}
      </DashboardSection>
      <AdminSummaryGrid variant="compact" mobileColumns={3} ariaLabel="Return quantities"
        items={[["quantity","Requested",ClipboardList],["received","Received",PackageCheck],["remaining","Remaining",Box]].map(([key,label,icon])=>
          ({key,label,icon,value:total(row.items || [],key),wrapLabel:true}))}/>
      <DashboardSection title="Return Details" density="compact" presentation="inline">
        <AdminDetailGrid items={[
          ["Reason",row.reason],["Method",methods[row.method] || "Needs handover method"],["Requested",date(row.created_at)],
          ["Supporting Reference",row.evidence],["Original Confirmed Sale",row.sale_reference],["Notes",row.notes],
          ["Courier Tracking",row.tracking_reference],["Handover Instructions",row.instructions],
        ].filter(([,value])=>value)}/>
      </DashboardSection>
      <DashboardSection title="Batches by Product" density="compact" presentation="inline" contentClassName="space-y-3">
        {groups.map(group=><div key={group[0].sku_id || group[0].label}>
          <h4 className="mb-1 type-body-sm font-semibold">{group[0].label || "Product"}{group[0].sku_code && ` · ${group[0].sku_code}`}</h4>
          <FactoryTable mobileLayout="stack" rowKey={line=>line.lot_id} rows={group}
            columns={[{key:"batch_no",label:"Batch"},{key:"quantity",label:"Requested",align:"right"},
              {key:"received",label:"Received",align:"right"},{key:"remaining",label:"Remaining",align:"right"}]}/>
        </div>)}
      </DashboardSection>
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
      <DashboardSection title="Activity History" density="compact" presentation="inline">
        <ol className="divide-y divide-border">{history.map(([at,text,actor],i)=><li key={`${at}-${i}`} className="flex flex-wrap justify-between gap-2 py-2 type-body-sm">
          <span>{text}{actor && ` · ${actor}`}</span><time className="text-text-secondary">{date(at)}</time>
        </li>)}</ol>
        {!!row.receipts?.length && <details className="mt-2 type-body-sm">
          <summary className="cursor-pointer font-semibold">Receipt evidence</summary>
          <ul className="space-y-2 pt-2">{row.receipts.map(receipt=><li key={receipt.id}>
            {receipt.quantity} packs · {conditions[receipt.condition]} · {receipt.storage} · {receipt.evidence}
            {receipt.issued_statement && <p>RM {receipt.credit_amount} credit for {receipt.issued_statement} · {[receipt.credit_code,receipt.credit_reference].filter(Boolean).join(" · ") || "Awaiting accounting credit"}</p>}
          </li>)}</ul>
        </details>}
      </DashboardSection>
    </div>
  </Drawer>;
}

function returnActions(row,manage,canReceive,canVerify) {
  const credit = canVerify && row.receipts?.some(receipt=>receipt.issued_statement && !receipt.credit_reference) ? ["record_credit"] : [];
  if (manage && row.status==="requested") return ["approve",...(canReceive && row.method==="drop_off"?["complete"]:[]),"reject","cancel"];
  if (manage && ["awaiting_return","partial"].includes(row.status)) return [...(canReceive?["receive"]:[]),...(row.method==="courier"?["tracking"]:[]),"cancel",...credit];
  return credit;
}
const actionText = {approve:"Approve Return",receive:"Receive & Inspect",complete:"Receive & Complete Return",reject:"Reject Return",cancel:"Cancel Remaining Return",record_credit:"Record Accounting Credit",tracking:"Update Tracking"};

export default function ConsignmentReturns({ programme,programmes,onProgramme,manage,canReceive,canVerify,notify }) {
  const [status,setStatus] = useState("");
  const [search,setSearch] = useState("");
  const [agent,setAgent] = useState("");
  const [cursors,setCursors] = useState([]);
  const [revision,refresh] = useState(0);
  const [selection,setSelection] = useState(null);
  const [snapshot,setSnapshot] = useState(null);
  const payload={status,search:search.trim(),agent_id:agent,after:cursors.at(-1) || null};
  const scope=JSON.stringify([programme,payload.search,agent]);
  const load=useResource(()=>factoryService.factoryAgentshipTrade(programme,"consignment_returns_queue",payload),
    programme?JSON.stringify([programme,payload,revision]):null);
  useEffect(()=>{if(load.data)setSnapshot({scope,...load.data});},[load.data,scope]);
  const summary=load.data?.summary ?? (snapshot?.scope===scope?snapshot.summary:null);
  const setFilter=(setter,value)=>{setter(value);setCursors([]);};
  const agents=load.data?.agents ?? snapshot?.agents ?? [];
  return <div className="space-y-4">
    <AdminSummaryGrid variant="compact" mobileColumns={2} ariaLabel="Return status summary"
      items={returnCards.map(card=>({...card,label:states[card.key],wrapLabel:true,value:summary?.[card.key],
        state:summary?.[card.key]!=null?"ready":load.loading?"loading":"unavailable",
        active:status===card.key,onClick:()=>setFilter(setStatus,status===card.key?"":card.key)}))}/>
    <AdminFilterToolbar compact presentation="surface"
      search={<AdminSearchField label="Search" placeholder="Return reference, agent or product" maxLength={120}
        value={search} onChange={value=>setFilter(setSearch,value)}/>}
      filters={<>
        <SelectField label="Programme" value={programme || ""} onChange={onProgramme}
          options={programmes.map(item=>({value:item.id,label:item.name}))}/>
        <SelectField label="Agent" searchable value={agent} onChange={value=>setFilter(setAgent,value)}
          options={[allFilterOption(""),...agents.map(item=>({value:item.id,label:item.name}))]}/>
        <SelectField label="Status" value={status} onChange={value=>setFilter(setStatus,value)}
          options={[allFilterOption(""),...options(states)]}/>
      </>}/>
    {load.error && <p role="alert" className="text-danger">{load.error}</p>}
    {!load.error && <FactoryDataSurface><FactoryTable mobileLayout="stack" loading={load.loading} rows={load.data?.items || []}
      emptyTitle={search || agent || status?"No matching returns":"No returns yet"} columns={[
        {key:"number",label:"Return / Consignment",render:row=><>{row.reference && <strong className="block">{row.reference}</strong>}{row.number}</>},
        {key:"agent_name",label:"Agent"},
        {key:"items",label:"Products",render:row=>groupProducts(row.items).map(([item])=>item.label || item.sku_code || "Product").join(", ")},
        {key:"reason",label:"Reason"},
        {key:"method",label:"Method",render:row=>methods[row.method] || "—"},
        {key:"created_at",label:"Requested Date",render:row=>date(row.created_at)},
        {key:"quantity",label:"Requested",align:"right",render:row=>total(row.items,"quantity")},
        {key:"received",label:"Received",align:"right",render:row=>total(row.items,"received")},
        {key:"remaining",label:"Remaining",align:"right",render:row=>total(row.items,"remaining")},
        {key:"status",label:"Status",render:row=><ReturnBadge state={row.status}/>},
        {key:"actions",label:"Actions",render:row=>{
          const actions=returnActions(row,manage,canReceive,canVerify).map(action=>({key:action,label:actionText[action],
            destructive:["reject","cancel"].includes(action),onClick:()=>setSelection({row,action})}));
          const primary=actions.find(action=>!action.destructive);
          return <FactoryRowActions onView={()=>setSelection({row,action:null})} primaryAction={primary}
            secondaryActions={actions.filter(action=>action!==primary)}/>;
        }},
      ]}/><AdminCursorPagination page={cursors.length+1} hasNext={Boolean(load.data?.next_cursor)} loading={load.loading}
        onPrevious={()=>setCursors(current=>current.slice(0,-1))}
        onNext={()=>setCursors(current=>[...current,load.data.next_cursor])}/></FactoryDataSurface>}
    {selection && <ReturnDetail key={selection.row.id+":"+selection.action} programme={programme} {...selection}
      locations={load.data?.locations || []} manage={manage} canReceive={canReceive} canVerify={canVerify}
      select={action=>setSelection({...selection,action})} close={()=>setSelection(null)}
      changed={()=>{setSelection(null);refresh(value=>value+1);notify?.({title:"Return updated",tone:"success"});}}/>}
  </div>;
}
