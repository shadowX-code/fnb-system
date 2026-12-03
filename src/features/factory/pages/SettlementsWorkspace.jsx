import { bankFields } from "../components/AgentAccountGovernance.jsx";
import AgentshipAuditHistory from "../components/AgentshipAuditHistory.jsx";
import { useState } from "react";
import { affiliateCommission, salesChannels } from "../utils/agentshipLabels.js";
import MonthPickerField from "../../../components/forms/MonthPickerField.jsx";
import SelectField from "../../../components/forms/SelectField.jsx";
import AdminSearchField from "../../../components/forms/AdminSearchField.jsx";
import AdminFilterToolbar, { allFilterOption } from "../../../components/layout/AdminFilterToolbar.jsx";
import DashboardSection from "../../../components/layout/DashboardSection.jsx";
import PageHeader from "../../../components/layout/PageHeader.jsx";
import AdminUnderlineTabs from "../../../components/navigation/AdminUnderlineTabs.jsx";
import { AdminCursorPagination } from "../../../components/tables/AdminPagination.jsx";
import Modal from "../../../components/feedback/Modal.jsx";
import AdminSummaryGrid from "../../../components/ui/AdminSummaryGrid.jsx";
import Drawer from "../../../components/ui/Drawer.jsx";
import StatusBadge from "../../../components/ui/StatusBadge.jsx";
import { formatOperationalMoment } from "../../../lib/dateTime.js";
import { factoryService } from "../../../services/factoryService.js";
import { FactoryDataSurface, FactoryTable } from "../components/FactoryDataDisplay.jsx";
import FactoryRowActions from "../components/FactoryRowActions.jsx";
import useResource from "../hooks/useAgentshipResource.js";
import { money } from "../utils/factoryFormatters.js";

const tabs = [{ value: "consignment", label: "Consignment" }, { value: "rewards", label: "Reward Payouts" }];
const rewardTabs = [{ value:"activity",label:"This Month" },{ value:"monthly",label:"Monthly Payouts" }];
const rewardLabels = { commission: affiliateCommission, rebate: "Monthly Rebate" };
const stage = {
  overdue: ["Overdue", "expired"], draft: ["Draft", "pending"], approved: ["Approved", "approved"], outstanding: ["Outstanding", "pending"],
  under_review: ["Payment under review", "submitted"], settled: ["Paid", "verified"], superseded: ["Replaced", "rejected"], scheduled:["Scheduled","pending"],
};
const paymentSteps = { submitted: "Under review", rejected: "Rejected", verified: "Verified" };
const kinds = Object.entries(rewardLabels).map(([value,label]) => ({ value,label }));
const statuses = { consignment: ["draft","scheduled","outstanding","under_review","overdue","settled"], rewards: ["draft","approved","settled"] };
const summaryMetrics = {
  consignment: [
    ["unissued","Confirmed, awaiting statement",money],["ready_count","Ready to issue"],["outstanding","Outstanding receivables",money],
    ["under_review","Payment under review",money],["overdue","Overdue receivables",money],["paid","Verified receipts",money],
  ],
  rewards: [
    ["draft_count","Ready to approve"],["awaiting_payout","Approved pending payout",money],
    ["paid","Payouts recorded",money],["reconciliation_count","Awaiting reconciliation"],
  ],
};
const formatDate = value => value ? formatOperationalMoment(value) : "—";
const monthName = value => value ? new Intl.DateTimeFormat("en-MY",{ month:"short",year:"numeric",timeZone:"UTC" }).format(new Date(value + "-01T00:00:00Z")) : "—";
const statementName = row => row?.number || row?.payout_reference || (row?.kind ? rewardLabels[row.kind] : "Unissued consignment statement");
const displayedStatus = row => row.status === "outstanding" && row.payment_status === "submitted" ? "under_review" : row.status;
const errorStyle = "type-body-sm text-danger";

function StatementBadge({ row, rewards }) {
  const state = displayedStatus(row);
  const [label, token] = state === "draft" || !rewards && state === "approved"
    ? [rewards ? "Ready to Approve" : "Ready to Issue","pending"] : stage[state] || [state,state];
  return <StatusBadge status={token}>{row.status === "settled" && rewards && Number(row.paid ?? row.amount) <= 0 && !row.payout_id ? "Reconciled" : label}</StatusBadge>;
}

function Facts({ values }) {
  return <dl className="grid gap-3 sm:grid-cols-3">{values.filter(([,value]) => value != null && value !== "").map(([title,value]) =>
    <div className="min-w-0" key={title}><dt className="type-caption text-text-secondary">{title}</dt>
      <dd className="break-words type-body-sm font-semibold">{value}</dd></div>)}</dl>;
}

function PaymentHistory({ items, programme, DownloadPaymentSlip }) {
  return <DashboardSection title="Payment history">
    <FactoryTable mobileLayout="stack" rows={items} emptyTitle="No payment evidence" columns={[
      { key:"reference",label:"Reference", render:p => <><strong>{p.reference_code || p.reference}</strong>
        {p.reference_code && <small className="block text-text-secondary">{p.reference}</small>}
        {p.method && <small className="block text-text-secondary">{p.method.replaceAll("_"," ")}</small>}</> },
      { key:"amount",label:"Amount",render:p => money(p.amount) },
      { key:"submitted_at",label:"Payment / review",render:p => <>{p.paid_on || formatDate(p.submitted_at)}
        {p.reviewed_at && <small className="block text-text-secondary">Reviewed {formatDate(p.reviewed_at)}</small>}</> },
      { key:"status",label:"Status",render:p => <StatusBadge status={p.status}>{paymentSteps[p.status] || p.status}</StatusBadge> },
      { key:"evidence",label:"Evidence",render:p => <div className="max-w-64 space-y-1 break-words">
        {p.has_slip ? <DownloadPaymentSlip programme={programme} payment={p} /> : p.evidence}
        {p.rejection_reason && <p className={errorStyle}>{p.rejection_reason}</p>}</div> },
    ]} />
  </DashboardSection>;
}

function RecordDrawer({ detail, programme, rewards, close, rowAction, adjust, DownloadPaymentSlip }) {
  const row = detail.data;
  const action = row && rowAction(row);
  return <Drawer title={row ? statementName(row) : "Statement details"} description={row?.agent_name}
    eyebrow={rewards ? "Company payable" : "Company receivable"} width="xl" onClose={close}
    footer={<><button type="button" className="btn-secondary" onClick={close}>Close</button>
      {adjust && row?.kind && row.status === "draft" && <button type="button" className="btn-secondary" onClick={() => adjust(row)}>Add Adjustment</button>}
      {action && <button type="button" className="btn-primary" disabled={action.disabled} onClick={action.onClick}>{action.label}</button>}</>}>
    {detail.loading && <p role="status">Loading statement…</p>}
    {detail.error && <p role="alert" className={errorStyle}>{detail.error}</p>}
    {row && <div className="space-y-4">
      <DashboardSection title="Statement summary" action={<StatementBadge row={row} rewards={rewards} />}>
        <Facts values={[
          ["Agent",row.agent_name], [rewards ? "Reward month" : "Payment due",rewards ? monthName(row.month) : row.due_date],
          [rewards ? "Final amount" : "Statement amount",money(row.amount)], ["Calculation subtotal",row.subtotal != null && money(row.subtotal)],
          ["Adjustments",row.adjustment_amount != null && money(row.adjustment_amount)], ["Outstanding",row.outstanding != null && money(row.outstanding)],
          ["Approved",row.approved_at && formatDate(row.approved_at)], ["Issued",["outstanding","under_review","settled"].includes(displayedStatus(row)) && !rewards && formatDate(row.created_at)],
        ].filter(([,v]) => v !== false)} />
        {row.changed && <p className={errorStyle} role="alert">The source sales changed. Run settlement recovery before issuing this statement.</p>}
      </DashboardSection>
      <DashboardSection title={rewards ? "Qualifying transactions" : "Confirmed sales"}>
        <FactoryTable mobileLayout="stack" rows={rewards ? row.lines || [] : row.items || []}
          rowKey={line => line.id || [line.source_id,line.mode,line.source_statement_id].join(":")}
          emptyTitle={rewards ? "No qualifying transactions" : "No confirmed sales"} columns={[
            { key:"source",label:"Transaction",render:l => <><strong>{l.order_number || salesChannels[l.mode] || "Confirmed sale"}</strong>
              {l.line_type === "late_return" && <small className="block text-text-secondary">Late return · {l.source_period?.slice(0,7)}</small>}</> },
            { key:"quantity",label:"Packs",render:l => l.quantity ?? l.quantity_packs ?? "—" },
            { key:"rank",label:"Rank",render:l => l.rank || "—" },
            { key:"policy_version",label:"Policy version",render:l => l.policy_version ?? "—" },
            { key:"basis",label:"Calculation basis",render:l => !rewards ? "Confirmed sale" : l.rate == null ? "—"
              : l.rate_basis === "per_pack" ? money(l.rate) + "/pack" : l.rate + "% · " + (l.rate_basis === "monthly_volume" ? "Monthly volume" : "Transaction rank") },
            ...(rewards ? [{ key:"net_product_amount",label:"Eligible product amount",align:"right",render:l => money(l.net_product_amount) }] : []),
            { key:"amount",label:rewards ? "Reward" : "Amount",align:"right",render:l => money(l.amount) },
          ]} />
      </DashboardSection>
      {rewards ? <>
        {!!row.adjustments?.length && <DashboardSection title="Manual adjustments">
          <FactoryTable mobileLayout="stack" rows={row.adjustments} rowKey={(adjustment,index) => adjustment.created_at || index} columns={[
            { key:"reference_code",label:"Reference",render:a => a.reference_code || "—" }, { key:"reason",label:"Reason" },{ key:"created_at",label:"Recorded",render:a => formatDate(a.created_at) },
            { key:"amount",label:"Amount",align:"right",render:a => money(a.amount) },
          ]} />
        </DashboardSection>}
        <DashboardSection title={Number(row.amount) > 0 || row.payout_id ? "Payout record" : "Reconciliation"}>
          {row.settlement_reference ? <Facts values={[["Payout reference",row.payout_reference],["Transfer / reconciliation reference",row.settlement_reference],["Recorded",formatDate(row.settled_at)],["Amount",money(row.amount)],
              ...(row.payout_destination ? bankFields(row.payout_destination).map(field => [field.label,field.value]) : [])]} /> :
            <p className="type-body-sm text-text-secondary">No payout or reconciliation has been recorded.</p>}
        </DashboardSection>
      </> : <>
        {["outstanding","under_review","settled"].includes(displayedStatus(row)) &&
          <PaymentHistory items={row.payment_history || []} programme={programme} DownloadPaymentSlip={DownloadPaymentSlip} />}
        {!!row.return_credits?.length && <DashboardSection title="Return credits">
          <FactoryTable mobileLayout="stack" rows={row.return_credits} rowKey={credit => credit.id} columns={[
            { key:"reference",label:"Reference",render:credit => credit.reference_code || credit.reference || "Awaiting accounting credit" },
            { key:"sale_reference",label:"Sales report" },
            { key:"amount",label:"Amount",align:"right",render:credit => money(credit.amount) },
          ]} />
        </DashboardSection>}
      </>}
      <AgentshipAuditHistory programme={programme} record={row.id} kind="settlement" refresh={row.status} />
    </div>}
  </Drawer>;
}

export default function SettlementsWorkspace({ manage, canApprove, canVerify, canRecordPayout, canRevealBank, CommandDialog, DownloadPaymentSlip, recordCommand }) {
  const params = new URLSearchParams(window.location.search);
  const [family,setFamily] = useState(params.get("family") === "rewards" ? "rewards" : "consignment");
  const [rewardView,setRewardView] = useState(params.get("statement") ? "monthly" : "activity");
  const [programmeChoice,setProgramme] = useState(params.get("programme") || "");
  const [filters,setFilters] = useState(() => ({
    month:"",agent_id:"",status:statuses[family].includes(params.get("status")) ? params.get("status") : "",kind:"",search:"",
  }));
  const [cursors,setCursors] = useState([]);
  const [selected,setSelected] = useState([]);
  const [detailId,setDetailId] = useState(params.get("statement"));
  const [activityAgent,setActivityAgent] = useState(null);
  const [command,setCommand] = useState(null);
  const [confirmation,setConfirmation] = useState(null);
  const [results,setResults] = useState(null);
  const [revision,setRevision] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const directory = useResource(() => factoryService.readFactoryAgents({ view:"agents" }), revision);
  const programmes = directory.data?.programmes || [];
  const programme = programmes.find(p => p.id === programmeChoice)?.id || directory.data?.programme_id || programmes[0]?.id;
  const rewards = family === "rewards";
  const activity = rewards && rewardView === "activity";
  const workspaceAction = rewards ? activity ? "reward_activity" : "reward_months" : "list";
  const listPayload = { family,...filters,after:cursors.at(-1) };
  const data = useResource(() => factoryService.factoryAgentshipSettlements(programme,workspaceAction,listPayload),
    programme ? JSON.stringify([programme,workspaceAction,listPayload,revision]) : null);
  const rewardScope = useResource(() => factoryService.factoryAgentshipSettlements(programme,"list",{ family:"rewards" }),
    rewards && programme ? JSON.stringify([programme,revision]) : null);
  const activityDetail = useResource(() => factoryService.factoryAgentshipSettlements(programme,"reward_activity",
    { family:"rewards",agent_id:activityAgent.agent_id,detail:true }),programme && activityAgent ? JSON.stringify([programme,activityAgent.agent_id,revision]) : null);
  const detail = useResource(() => factoryService.factoryAgentshipSettlements(programme,"detail",{ family,id:detailId }),
    programme && detailId ? JSON.stringify([programme,family,detailId,revision]) : null);
  const summary = data.data?.summary && (rewards ? data.data.summary : {
    ...data.data.summary,ready_count:(data.data.summary.draft_count || 0)+(data.data.summary.approved_count || 0),
  });
  const resetList = () => { setCursors([]); setSelected([]); };
  const resetScope = () => {
    setDetailId(null); setActivityAgent(null); setResults(null); setError(""); resetList();
    setFilters({ month:"",agent_id:"",status:"",kind:"",search:"" });
  };
  const change = (key,value) => { resetList(); setFilters(old => ({ ...old,[key]:value })); };
  const ask = (action,rows = []) => { setError(""); setConfirmation({ action,rows }); };
  const selectedMonth = rewardScope.data?.last_closed_month;
  const needsClosedMonth = rewards && Boolean(filters.month) && filters.month > selectedMonth;

  async function run(mutate,after) {
    if (busy) return;
    setError(""); setBusy(true);
    try {
      const response = await mutate();
      after(response);
      setRevision(prev => prev+1);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }

  function confirm() {
    const { action,rows } = confirmation;
    const payload = action === "generate" ? {
      agent_id:filters.agent_id,month:filters.month || (rewards ? selectedMonth : ""),kind:filters.kind,
    } : action === "approve" ? {
      ids:rows.map(row => row.id),expected_amounts:Object.fromEntries(rows.map(row => [row.id,row.amount])),
    } : { id:rows[0].id,expected_amount:rows[0].amount };
    void run(() => factoryService.factoryAgentshipSettlements(programme,action,{ family,...payload }), response => {
      setConfirmation(null); setSelected([]);
      if (action === "issue") { setDetailId(response.id); setResults({ action,items:[] }); }
      else { setResults({ action,items:response.results || [] }); }
    });
  }

  function submitCommand(action,payload) {
    const call = command.family === "trade" ? factoryService.factoryAgentshipTrade : command.family === "settlements"
      ? factoryService.factoryAgentshipSettlements : factoryService.factoryAgentshipEarnings;
    void run(() => call(programme,action,payload), () => { setCommand(null); setResults({ action:"updated",items:[] }); });
  }

  function rowAction(row) {
    if (row.changed) return null;
    const state = displayedStatus(row);
    if (canApprove && !rewards && ["draft","approved"].includes(state)) return { label:"Review & Issue",
      onClick:() => detailId === row.id ? ask("issue",[row]) : setDetailId(row.id) };
    if (canApprove && state === "draft" && rewards) return { label:"Approve",onClick:() => ask("approve",[row]) };
    if ((state === "under_review" && canVerify) || (state === "outstanding" && manage)) {
      return { label:state === "under_review" ? "Verify Payment" : "Record Payment",disabled:busy,
        onClick:() => {
          void run(async () => {
            const current = row.payment ? row : await factoryService.factoryAgentshipSettlements(programme,"detail",{ family,id:row.id });
            if (displayedStatus(current) !== state) throw Error("Payment status changed. Refresh and choose the current action.");
            return current;
          }, current => setCommand(recordCommand("trade",state === "under_review" ? "review_statement_payment" : "staff_statement_payment",current)));
        } };
    }
    return null;
  }

  const workspaceError = directory.error || data.error || (rewards && rewardScope.error);
  const filtered = Object.values(filters).some(Boolean);
  const title = confirmation?.action === "generate" ? "Run settlement recovery" : confirmation?.action === "issue" ? "Issue consignment statement" : "Approve statements";
  const rowList = data.data?.items || [];
  const visibleDrafts = rewards && !activity ? rowList.flatMap(row => (row.components || []).filter(part => part.status === "draft")) : [];
  const visibleDraftIds = visibleDrafts.map(row => row.id);
  const agents = (rewards ? rewardScope.data?.agents : data.data?.agents) || [];

  function payoutAction(row) {
    if (row.status === "settled") return null;
    const parts = row.components || [];
    if (row.status === "draft") return canApprove ? { label:"Approve",onClick:() => ask("approve",parts.filter(part => part.status === "draft")) } : null;
    if (!canRecordPayout) return null;
    const isTransfer = Number(row.awaiting_payout) > 0;
    if (isTransfer && (!canRevealBank || row.payout_destination_ready === false)) return null;
    const title = isTransfer ? "Record Payout" : "Record Reconciliation";
    return { label:title,disabled:busy,onClick:() => {
      const open = bank => setCommand({ family:"settlements",action:"record_reward_transfer",title,bank,
        record:{ amount:row.awaiting_payout },payload:{ family:"rewards",agent_id:row.agent_id,month:row.period.slice(0,7),
          amount:row.awaiting_payout,ids:parts.filter(part=>part.status==="approved").map(part=>part.id),
          ...(bank && {bank_version_id:bank.version_id}) } });
      setError("");
      if (!isTransfer) { open(null); return; }
      void run(async () => {
        const result = await factoryService.factoryAgentshipSettlements(programme,"payout_destination",{ family:"rewards",agent_id:row.agent_id });
        if (!result.destination) throw Error(result.bank_change_pending ? "A bank account change is pending review." : "This Agent needs a bank account for the current profile.");
        return result.destination;
      }, open);
    } };
  }
  return <div className="space-y-4">
    <PageHeader section="Agentship" title="Settlements" description={rewards ? "Company payables for Monthly Rebate and Affiliate Commission." : "Company receivables for confirmed consignment sales."} />
    <AdminUnderlineTabs tabs={tabs} value={family} ariaLabel="Settlements" onChange={value => { setFamily(value); resetScope(); }} />
    {rewards && <AdminUnderlineTabs tabs={rewardTabs} value={rewardView} ariaLabel="Reward Payouts"
      onChange={value => { setRewardView(value); resetScope(); }} />}
    <AdminFilterToolbar compact presentation="surface"
      search={<AdminSearchField label="Search" placeholder={rewards && activity ? "Search agent…" : "Reference or agent"} maxLength={120} value={filters.search}
        onChange={value => change("search",value)} />}
      filters={<>
        <SelectField label="Programme" value={programme || ""} options={programmes.map(p => ({ value:p.id,label:p.name }))}
          onChange={value => { setProgramme(value); resetScope(); }} />
        {!activity && <MonthPickerField label={rewards ? "Reward month" : "Due month"} allowAll value={filters.month} maxMonth={rewards ? selectedMonth : undefined}
          onChange={value => change("month",value)} />}
        <SelectField label="Agent" searchable value={filters.agent_id} options={[allFilterOption(""),...agents.map(a => ({ value:a.agent_id,label:a.agent_name }))]
        } onChange={value => change("agent_id",value)} />
        {!activity && <SelectField label="Status" value={filters.status} options={[allFilterOption(""),...statuses[family].map(value => ({ value,
          label:value === "draft" ? rewards ? "Ready to Approve" : "Ready to Issue" : stage[value][0] }))]
        } onChange={value => change("status",value)} />}
        {rewards && !activity && <SelectField label="Reward type" value={filters.kind} options={[allFilterOption(""),...kinds]} onChange={value => change("kind",value)} />}
      </>} />
    {activity && data.data?.business_month && <p className="type-body-sm text-text-secondary">
      {monthName(data.data.business_month)} · Malaysia time. Monthly Rebate is estimated until approval. Return adjustments can refer to earlier months.
    </p>}
    {summary && <AdminSummaryGrid ariaLabel={rewards ? "Company payables" : "Company receivables"} mobileColumns={2} variant="compact"
      items={summaryMetrics[family].map(([key,label,format]) => ({ key,label,value:format ? format(summary[key]) : summary[key] }))} />}
    {workspaceError && <div role="alert" className={errorStyle}>{workspaceError} <button className="btn-secondary" onClick={() => setRevision(prev => prev+1)}>Retry</button></div>}
    {!command && !confirmation && error && <p role="alert" className={errorStyle}>{error}</p>}
    {results && <DashboardSection title={{ approve:"Approval results",generate:"Settlement recovery results",issue:"Statement issued",updated:"Record updated" }[results.action]}
      action={<button type="button" className="btn-secondary" onClick={() => setResults(null)}>Dismiss</button>}>
      {results.items.length ? <FactoryTable rows={results.items} rowKey={(r,i) => [r.id || r.agent_id,r.kind,r.period,i].join(":")} mobileLayout="stack" columns={[
        { key:"agent",label:"Agent",render:r => r.agent_name || "Unavailable" },
        { key:"period",label:"Period",render:r => r.period || "—" },
        ...(rewards ? [{ key:"kind",label:"Reward type",render:r => rewardLabels[r.kind] || "—" }] : []),
        { key:"result",label:"Result",render:r => r.message ? <span className={errorStyle}>{r.message}</span> : <StatementBadge row={r} rewards={false} /> },
      ]} /> : results.action === "generate" ? <p className="type-body-sm">No additional statements are ready in this scope.</p> : null}
    </DashboardSection>}
    {programme && !workspaceError && <FactoryDataSurface>
      {canApprove && visibleDraftIds.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
        <label className="flex items-center gap-2 type-body-sm"><input type="checkbox"
          checked={selected.length === visibleDraftIds.length} onChange={event => setSelected(event.target.checked ? visibleDraftIds : [])} />
          Select items ready to approve{selected.length > 0 && <span className="text-text-secondary">({selected.length} selected)</span>}
        </label>
        {selected.length > 0 && <button type="button" className="btn-primary"
          onClick={() => ask("approve",visibleDrafts.filter(row => selected.includes(row.id)))}>Approve Selected</button>}
      </div>}
      <FactoryTable mobileLayout="stack" rows={rowList} loading={data.loading} rowKey={r => r.id || r.agent_id+(r.period || "")}
        emptyTitle={filtered ? "No matching records" : activity ? "No qualifying activity this month" : "No statements yet"}
        emptyDescription={filtered ? "Change the filters to see other records." : activity ? undefined : rewards
          ? "Qualifying rewards appear here after the Malaysia reporting month closes." : "Confirmed sales appear here when the settlement date arrives."}
        columns={activity ? [
          { key:"agent_name",label:"Agent" },{ key:"packs",label:"Qualifying packs",align:"right" },
          { key:"commission",label:"Qualified Affiliate Commission",align:"right",render:r => money(r.commission) },
          { key:"rebate",label:"Estimated Monthly Rebate",align:"right",render:r => money(r.rebate) },
          { key:"adjustments",label:"Return adjustments",align:"right",render:r => money(r.return_adjustments) },
          { key:"actions",label:"Actions",align:"right",render:r => <FactoryRowActions viewLabel="View sources" onView={() => setActivityAgent(r)} /> },
        ] : rewards ? [
          ...(canApprove && visibleDraftIds.length ? [{ key:"select",label:"Select",render:row => {
            const ids = (row.components || []).filter(part => part.status === "draft").map(part => part.id);
            return ids.length > 0 && <input type="checkbox" aria-label={"Select rewards for " + row.agent_name}
              checked={ids.every(id => selected.includes(id))} onChange={e => setSelected(items => e.target.checked
                ? [...new Set([...items,...ids])] : items.filter(id => !ids.includes(id)))} />;
          } }] : []),
          { key:"period",label:"Reward month",render:r => monthName(r.period.slice(0,7)) },
          { key:"agent_name",label:"Agent" },
          { key:"payout_references",label:"Payout reference",render:r => r.payout_references?.join(", ") || "—" },
          { key:"components",label:"Reward statements",render:r => <div className="space-y-1">{(r.components || []).map(part =>
            <button className="btn-ghost block text-left" type="button" key={part.id} onClick={() => setDetailId(part.id)}>
              {rewardLabels[part.kind]} · {money(part.amount)}
            </button>)}</div> },
          { key:"amount",label:"Monthly total",align:"right",render:r => <><strong>{money(r.amount)}</strong>
            {r.status === "approved" && <small className="block text-text-secondary">{money(r.awaiting_payout)} pending</small>}</> },
          { key:"status",label:"Status",render:r => <><StatementBadge row={r} rewards />
            {r.payout_destination_ready === false && <small className="block text-text-secondary">{r.payout_bank_change_pending ? "Bank change under review" : "Bank account required"}</small>}</> },
          { key:"actions",label:"Actions",render:r => <FactoryRowActions onView={() => setDetailId(r.components[0].id)}
            primaryAction={payoutAction(r)} /> },
        ] : [
          { key:"reference",label:"Reference" },
          { key:"agent_name",label:"Agent" },
          { key:"period",label:"Due date" },
          { key:"amount",label:"Receivable",align:"right",render:r => money(r.amount) },
          { key:"status",label:"Status",render:r => <StatementBadge row={r} rewards={false} /> },
          { key:"actions",label:"Actions",align:"right",render:r => <FactoryRowActions viewLabel={r.status === "draft" ? "Review" : "View details"}
            onView={() => setDetailId(r.id)} primaryAction={rowAction(r)} /> },
        ]} />
      <AdminCursorPagination page={cursors.length+1} loading={data.loading} hasNext={Boolean(data.data?.next_cursor)}
        onPrevious={() => { setSelected([]); setCursors(old => old.slice(0,-1)); }}
        onNext={() => { setSelected([]); setCursors(old => [...old,data.data.next_cursor]); }} />
    </FactoryDataSurface>}
    {manage && programme && !activity && <details className="card p-3">
      <summary className="cursor-pointer type-body-sm font-semibold">Exception handling</summary>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <p className="type-body-sm text-text-secondary">Recover statements after a missed run or changed source evidence.</p>
        <button type="button" className="btn-secondary" disabled={!data.data || needsClosedMonth || rewards && !selectedMonth}
          onClick={() => ask("generate")}>Run Settlement Recovery</button>
      </div>
    </details>}
    {activityAgent && <Drawer title={activityAgent.agent_name} eyebrow="This Month" width="lg" onClose={() => setActivityAgent(null)}>
      {activityDetail.error && <p role="alert" className={errorStyle}>{activityDetail.error}</p>}
      {!activityDetail.error && <FactoryTable mobileLayout="stack" loading={activityDetail.loading}
        rows={activityDetail.data?.items?.[0]?.lines || []} emptyTitle="No qualifying source lines"
        rowKey={line => [line.reward_kind,line.source_id,line.source_statement_id].join(":")}
        columns={[
          { key:"source",label:"Source",render:l => <>
            {l.order_id ? <a className="font-semibold text-primary-ink underline" href={
              "/factory/agent-programme/" + (l.mode === "consignment" ? "consignment" : "orders") + "?" +
              new URLSearchParams({ programme, order:l.order_id, ...(l.mode !== "consignment" && { mode:l.mode }) })
            }>{l.order_number}</a> : salesChannels[l.mode] || "Trade activity"}
            {l.line_type === "late_return" && <small className="block">Return adjustment · {l.source_period?.slice(0,7)}</small>}</> },
          { key:"reward_kind",label:"Basis",render:l => l.reward_kind === "rank" ? "Rank qualification" : rewardLabels[l.reward_kind] },
          { key:"quantity_packs",label:"Packs",align:"right" },
          { key:"net_product_amount",label:"Product amount",align:"right",render:l => money(l.net_product_amount) },
          { key:"amount",label:"Reward amount",align:"right",render:l => money(l.amount) },
        ]} />}
    </Drawer>}
    {detailId && !command && !confirmation && <RecordDrawer detail={detail} programme={programme} close={() => setDetailId(null)}
      rewards={rewards} rowAction={rowAction} DownloadPaymentSlip={DownloadPaymentSlip}
      adjust={canApprove ? row => {setError("");setCommand(recordCommand("earnings","earnings_adjust",row));} : null} />}
    {command && <CommandDialog command={command} programme={programme} busy={busy} error={error}
      close={() => setCommand(null)} submit={submitCommand} />}
    {confirmation && <Modal title={title} onClose={busy ? undefined : () => setConfirmation(null)} footer={<>
      <button className="btn-secondary" type="button" disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button>
      <button className="btn-primary" type="button" disabled={busy} onClick={confirm}>{busy ? "Working…" : confirmation.action === "approve" ? "Approve" : confirmation.action === "issue" ? "Issue Statement" : "Run Recovery"}</button>
    </>}>
      <p className="type-body-sm">{confirmation.action === "issue" ? `Issue ${money(confirmation.rows[0].amount)} to the agent. The issued statement will appear in Agent Portal Payments.` :
        confirmation.action === "approve" ? "Approve the selected statements after FeedX rechecks their source transactions and amounts." :
        rewards ? "Recover eligible statements for " + monthName(filters.month || selectedMonth) + "." :
          "Recover unissued confirmed sales whose policy-based due date has arrived."}</p>
      {error && <p className={errorStyle} role="alert">{error}</p>}
    </Modal>}
  </div>;
}
