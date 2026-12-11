import {useEffect,useMemo,useState} from 'react';
import {History} from 'lucide-react';
import Timeline from '../../components/ui/Timeline.jsx';
import AdminSegmentedControl from '../../components/forms/AdminSegmentedControl.jsx';
import {activityRuns,plannerActivity} from './plannerActivity.js';

const PAGE=10;
export default function PlannerActivity({history=[],task,loadHistory}){
 const [all,setAll]=useState(false),[limit,setLimit]=useState(PAGE);
 const [expanded,setExpanded]=useState(false),[result,setResult]=useState(null);
 const revision=task?.revision,taskId=task?.id;
 const deferred=Number.isInteger(task?.history_count)&&!!loadHistory;
 useEffect(()=>{
  if(!expanded||!deferred)return;
  let live=true;
  loadHistory(task).then(rows=>{if(live)setResult({revision,rows});})
   .catch(()=>{if(live)setResult({revision,error:true});});
  return()=>{live=false};
 },[expanded,deferred,loadHistory,taskId,revision]);
 const events=useMemo(()=>plannerActivity(deferred?result?.rows||[]:history),[deferred,result,history]);
 const filtered=all?events:events.filter(event=>event.action!=='ordered');
 const visible=filtered.slice(0,limit),runs=activityRuns(visible);
 const count=deferred?task.history_count:events.length;
 if(!count)return null;
 return <details className="planner-activity" onToggle={event=>setExpanded(event.currentTarget.open)}><summary><History size={16}/>Activity <span>{count}</span></summary>
  {deferred&&(result?.revision!==revision||result.error)?<p role={result?.revision===revision&&result.error?'alert':'status'}>{result?.revision===revision&&result.error?'Could not load activity. Reopen to retry.':'Loading activity…'}</p>:<>
  <div className="planner-activity-controls"><span className="admin-form-field-label">Activity view</span><AdminSegmentedControl label="Activity view" value={all?'all':'recent'} onChange={value=>{setAll(value==='all');setLimit(PAGE)}} options={[{value:'recent',label:'Recent activity'},{value:'all',label:'All'}]}/><small>{filtered.length?`${visible.length} of ${filtered.length}`:'No meaningful activity yet'}</small></div>
  {!all&&events.length>filtered.length?<p className="planner-activity-note">{events.length-filtered.length} order {events.length-filtered.length===1?'update':'updates'} hidden from Recent activity</p>:null}
  <Timeline events={runs.map(run=>run.ordered?{...run.events[0],id:`order-${run.id}`,actor:null,metadata:null,feedback:null,description:`${run.events.length} ${run.events.length===1?'event':'events'}`,actions:<details className="planner-order-activity"><summary>Show order history</summary><Timeline events={run.events} newestFirst={false} variant="activity" timeZone="Asia/Kuala_Lumpur"/></details>}:run.events[0])} newestFirst={false} variant="activity" timeZone="Asia/Kuala_Lumpur" groupByDate empty="No meaningful activity yet."/>

  {visible.length<filtered.length?<button type="button" className="btn-secondary" onClick={()=>setLimit(value=>value+PAGE)}>Load More</button>:null}
  </>}</details>;
}
