import {useMemo,useState} from 'react';
import {ChevronRight,Layers,BookOpen,Activity,Network,TriangleAlert} from 'lucide-react';
import {businessWorkspaceLabels as workspaceLabels} from './businessModuleProjection.js';
import Badge from '../../components/ui/Badge.jsx';
import AdminSummaryGrid from '../../components/ui/AdminSummaryGrid.jsx';
import AssistantCapabilityDetail from './AssistantCapabilityDetail.jsx';
import DataTable from '../../components/tables/DataTable.jsx';
import AdminFilterToolbar from '../../components/layout/AdminFilterToolbar.jsx';
import AdminSearchField from '../../components/forms/AdminSearchField.jsx';
import SelectField from '../../components/forms/SelectField.jsx';
import {capabilityInventory,filterCapabilityInventory,capabilityTableRows,capabilityStatuses} from './assistantCapabilityPresentation.js';
import {enabledOperations,governingRows,summarize,verificationLabels,gapLabels,accessLabels} from './assistantGovernance.js';

const defaultFilters={query:'',workspace:'all',domain:'all',status:'all',gap:'all',live:'all',access:'all'};
const options=labels=>[{value:'all',label:'All'},...Object.entries(labels).map(([value,label])=>({value,label}))];
const empty=<span className="text-text-secondary" aria-label="Not available">—</span>;
function Group({row,collapsed,toggle,ready,history}){
 const s=summarize(row.members);
 return <button type="button" className="flex-wrap" aria-expanded={!collapsed} onClick={toggle}>
  <ChevronRight size={15} aria-hidden="true" className={collapsed?'':'rotate-90'}/>{row.label}
  <small className="flex flex-wrap justify-end gap-x-4 gap-y-1 max-sm:w-full max-sm:justify-start">
   <span>{row.count} {row.count===1?'module':'modules'}</span>
   {ready&&<><span>{s.covered} enabled</span><span>{s.measured} semantic</span>
    <span>{history?s.live:'—'} {history&&s.live===1?'live check':'live checks'}</span><span>{s.gaps} {s.gaps===1?'gap':'gaps'}</span></>}
  </small>
 </button>;
}
export default function NativeAssistantCapabilities({data,canEdit,busy,onFeature}){
 const [filters,setFilters]=useState(defaultFilters),[selected,setSelected]=useState(null);
 const [collapsed,setCollapsed]=useState(()=>new Set(Object.keys(workspaceLabels).filter(key=>key!=='factory').map(key=>'workspace:'+key)));
 const {capabilities,guidance_sources,coverage}=data.runtime;
 const available=Array.isArray(capabilities),ready=available&&!!coverage?.details,history=ready&&coverage.historyAvailable;
 const inventory=useMemo(()=>governingRows(capabilityInventory(capabilities||[],guidance_sources),coverage,available),[capabilities,guidance_sources,coverage,available]);
 const filtered=filterCapabilityInventory(inventory,filters),rows=capabilityTableRows(filtered,collapsed),s=summarize(inventory);
 const domains=Object.fromEntries(inventory.filter(row=>filters.workspace==='all'||row.workspace===filters.workspace).map(row=>[row.domainKey,row.workspaceLabel+' / '+row.domain]));
 const actionOwners=inventory.filter(row=>row.operations.some(o=>o.kind==='ACTION'&&o.module_id===row.id));
 const actions=actionOwners.flatMap(row=>row.operations.filter(o=>o.kind==='ACTION'));
 const readyActions=actions.filter(o=>o.connection_enabled&&o.ai_execution_enabled).length;
 const fields=[['workspace','Workspace',workspaceLabels],['domain','Domain',domains],['status','AI access',capabilityStatuses],
  ['gap','Coverage gap',gapLabels],['live','Live verification',verificationLabels],['access','Your access',accessLabels]];
 const change=(key,value)=>{if(value!==defaultFilters[key])setCollapsed(new Set());setFilters(prev=>({...prev,[key]:value,...key==='workspace'?{domain:'all'}:{}}));};
 const activeFilters=[['query','Search',{}],...fields].flatMap(([key,label,labels])=>filters[key]!==defaultFilters[key]?
  [{key,label,value:labels[filters[key]]||filters[key],onRemove:()=>change(key,defaultFilters[key])}]:[]);
 const cards=[
  {label:'Business modules',value:s.modules,icon:Layers,helper:available?s.reads+' registered READs':'Registry only'},
  {label:'Enabled modules',value:available?s.covered:'—',icon:Network,helper:available?s.enabledReads+' READ policies enabled':'Policy unavailable'},
  {label:'Semantic coverage',value:ready?s.measured:'—',icon:BookOpen,helper:ready?s.linked+' linked modules':'Definitions unavailable'},
  {label:'Live verification',value:history?s.live:'—',icon:Activity,helper:history?s.tested+(s.tested===1?' module':' modules')+' tested · 30 days':'History unavailable'},
  {label:'Material gaps',value:available?s.gaps:'—',icon:TriangleAlert,tone:'warning',helper:'No enabled READ · applicable'},
 ];
 const shown=(r,value)=>!r.known?'Unknown':value||empty;
 const columns=[
  {key:'label',header:'Module',render:r=><span className="block min-w-0 whitespace-normal pl-4 font-medium max-sm:pl-0">{r.label}</span>},
  {key:'read',header:'READ',render:r=>r.reads.length?<span title="Enabled / registered">{r.enabled.length}/{r.reads.length}{r.sharedReadCount>0&&<small className="block text-text-secondary">Shared</small>}</span>:empty},
  {key:'knowledge',header:'Knowledge',render:r=>shown(r,r.docs?'Source':r.guide?'Guide':null)},
  {key:'semantics',header:'Semantics',render:r=>shown(r,r.measured?'Defined':null)},
  {key:'analysis',header:'Analysis',render:r=>shown(r,r.analysis?'Defined':r.enabled.length?'Basic':null)},
  {key:'linked',header:'Cross-domain',render:r=>shown(r,r.related.length||null)},
  {key:'action',header:'ACTION',render:r=>r.operations.filter(o=>o.kind==='ACTION').length||empty},
  {key:'status',header:'AI access',render:r=><><Badge tone={r.status==='connected'?'success':r.status==='partial'?'warning':'neutral'}>{!available?'Unknown':r.gaps.includes('excluded')?'N/A':capabilityStatuses[r.status]}</Badge>
   {r.enabled.length>0&&<small className="block text-text-secondary">{accessLabels[r.access]}</small>}</>},
  {key:'live',header:'Live verification',render:r=>!r.authorized.length?empty:<Badge tone={r.live==='checked'?'info':['limited','failed'].includes(r.live)?'warning':'neutral'}>{verificationLabels[r.live]}</Badge>},
  {key:'manage',header:'Manage',render:r=><button className="btn-secondary min-h-10" type="button" aria-label={'Manage '+r.label} onClick={()=>setSelected(r.id)}>Manage</button>},
 ];
 const supported=enabledOperations(capabilities||[],coverage);
 const selectedRow=inventory.find(row=>row.id===selected);
 return <section className="space-y-3" aria-label="AI Capabilities">
  <AdminSummaryGrid items={cards} variant="compact" mobileColumns={2} ariaLabel="Platform intelligence coverage"/>
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
   <h3 className="text-sm font-semibold">AI access policies</h3>
   {available&&<div className="flex flex-wrap items-center gap-x-3 text-xs text-text-secondary">
    <p>{s.allowedReads} {s.allowedReads===1?'READ':'READs'} authorized for you</p>
    <p aria-label="Registered capability coverage">{s.enabledReads} enabled READ · {readyActions} of {actions.length} ACTION policies ready</p>
    {actionOwners.map(row=><button key={row.id} type="button" className="min-h-10 font-medium text-primary-ink underline underline-offset-4" onClick={()=>setSelected(row.id)}>{row.label} actions</button>)}
   </div>}
  </div>
  {supported&&<p className="text-xs text-text-secondary" aria-label="Supported read operations">Enabled READ contracts by operation · Group {supported.group} · Rank {supported.rank} · Compare periods {supported.period_comparison} · Retrieve text {supported.retrieve_text}. Live checks are shown separately.</p>}
  <AdminFilterToolbar compact denseFields presentation="inline" search={<AdminSearchField label="Search modules" value={filters.query} onChange={v=>change('query',v)} placeholder="Module, domain or capability"/>}
   filters={<>{fields.map(([key,label,labels])=><SelectField key={key} label={label} value={filters[key]} onChange={v=>change(key,v)} options={options(labels)}/>)}</>}
   activeFilters={activeFilters} onClear={()=>setFilters(defaultFilters)}/>
  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
   <p role="status">{filtered.length} of {s.modules} business modules · READ shows enabled / registered · Live checks cover your reads, not answer accuracy.</p>
   <div className="flex gap-3"><button type="button" className="min-h-10 hover:text-primary-ink focus-visible:outline" onClick={()=>setCollapsed(new Set())}>Expand all</button>
   <button type="button" className="min-h-10 hover:text-primary-ink focus-visible:outline" onClick={()=>setCollapsed(new Set(inventory.map(row=>'workspace:'+row.workspace)))}>Collapse all</button></div>
  </div>
  {!available&&<p role="status" className="text-sm text-text-secondary">AI access policies are unavailable. Refresh before changing access.</p>}
  {!filtered.length?<p className="py-6 text-sm text-text-secondary">No modules match these filters.</p>:<DataTable columns={columns} rows={rows} getRowKey={row=>row.id} density="compact" minWidth={1140} mobileLayout="stack" getRowClassName={()=>'bg-surface'} renderGroupRow={row=>row.group?{level:row.group,content:<Group row={row} ready={ready} history={history} collapsed={collapsed.has(row.id)} toggle={()=>setCollapsed(previous=>{const next=new Set(previous);next.has(row.id)?next.delete(row.id):next.add(row.id);return next;})}/>}:null}/>}
  {selectedRow&&<AssistantCapabilityDetail key={selectedRow.id} row={selectedRow} onSelect={setSelected} data={data} canEdit={canEdit} busy={busy} onFeature={onFeature} onClose={()=>setSelected(null)}/>}
 </section>;
}
