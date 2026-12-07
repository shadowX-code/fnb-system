import {useCallback,useState} from 'react';
import {assistantCall} from './nativeAssistantService.js';
import {useAssistantSettingsQuery} from './useAssistantSettingsQuery.js';
import AdminSummaryGrid from '../../components/ui/AdminSummaryGrid.jsx';
import AdminFormField from '../../components/forms/AdminFormField.jsx';
import SelectField from '../../components/forms/SelectField.jsx';
import Badge from '../../components/ui/Badge.jsx';
import {formatOperationalMoment} from '../../lib/dateTime.js';
import {formatVoiceCost,formatVoiceDuration} from './voiceUsageSummary.js';

const dailyFields=[
 ['text_daily_requests','Staging Text requests per day'],
 ['text_daily_tokens','Staging Text tokens per day'],
 ['text_user_daily_requests','Text requests per user per day'],
 ['text_user_daily_tokens','Text tokens per user per day'],
 ['voice_daily_minutes','Staging Voice minutes per day'],
 ['voice_user_daily_minutes','Voice minutes per user per day'],
];
const usd=nano=>formatVoiceCost(nano==null?null:Math.round(Number(nano)));
const boundedNumber=value=>value===''?null:Number(value);
const budgetDollars=cents=>cents==null?'':String(cents/100);
const inputAmount=(value,factor=1)=>value===''?null:Math.round(Number(value)*factor);

export default function UsageBudgetPanel({onSaved}){
 const [scope,setScope]=useState('environment');
 const [draft,setDraft]=useState(null);
 const [saving,setSaving]=useState(false);
 const [message,setMessage]=useState('');
 const [saveError,setSaveError]=useState('');
 const read=useCallback(signal=>assistantCall('usage_governance',{},signal),[]);
 const {data,error,loading,refresh}=useAssistantSettingsQuery('usage_governance',read,{paused:!!draft||saving});
 const selected=data?.scopes?.find(item=>item.id===scope);
 if(error)return <p role="alert" className="text-sm text-rose-700">{error} <button className="btn-secondary" type="button" onClick={()=>void refresh()}>Retry budget settings</button></p>;
 if(!data)return loading?<p role="status" className="text-sm text-text-secondary">Loading AI usage budgets…</p>:null;
 if(!data.can_edit||!selected)return null;
 const {limits,usage}=selected;
 const limitNano=limits.monthly_budget_cents*1e7;
 const ratio=limitNano>0?Number(usage.allowance_nano)/limitNano:0;
 const alert=ratio>=.9?90:ratio>=.7?70:null;
 const environment=scope==='environment';

 function edit(){
  setMessage('');setSaveError('');
  setDraft({revision:data.revision,dollars:budgetDollars(limits.monthly_budget_cents),enforce:limits.enforce_monthly===true,
   daily:Object.fromEntries(dailyFields.map(([key])=>[key,String(limits[key]??'')]))});
 }

 async function save(event){
  event.preventDefault();
  if(!draft||saving)return;
  setSaving(true);setSaveError('');
  try{
   await assistantCall('usage_policy_save',{scope,revision:draft.revision,limits:{
    monthly_budget_cents:inputAmount(draft.dollars,100),enforce_monthly:draft.enforce,
    ...(environment?Object.fromEntries(dailyFields.map(([key])=>[key,boundedNumber(draft.daily[key])])):{}),
   }});
   if(await refresh()){
    setDraft(null);setMessage('FeedX usage settings saved.');await onSaved?.();
   }else setSaveError('The policy was saved. Reload this view before editing again.');
  }catch(cause){setSaveError(cause.message);}finally{setSaving(false);}
 }

 return <section aria-labelledby="assistant-monthly-budget" className="space-y-3 border-b border-border pb-4">
  <div className="flex flex-wrap items-end justify-between gap-2">
   <div>
    <h3 id="assistant-monthly-budget" className="text-sm font-semibold">AI usage budgets</h3>
    <p className="text-xs text-text-secondary">FeedX allowances · Resets {formatOperationalMoment(data.monthly_reset_at)}</p>
   </div>
   <SelectField label="Budget scope" value={scope} disabled={!!draft||saving} onChange={value=>{setScope(value);setMessage('');}}
    options={data.scopes.map(item=>({value:item.id,label:item.label}))}/>
  </div>
  <AdminSummaryGrid variant="compact" mobileColumns={2} className="lg:grid-cols-4" ariaLabel="Monthly AI usage"
   items={[
    {key:'text',label:'Text estimate',value:usd(usage.text_recorded_nano),helper:environment?`${usage.text_turns} requests · ${usage.text_tokens??0} recorded tokens · ${usage.missing_text_cost} unpriced`:null},
    {key:'voice',label:'Voice estimate',value:usd(usage.voice_recorded_nano),helper:environment?formatVoiceDuration(usage.voice_seconds)+' connected':null},
    {key:'allowance',label:'Budget usage',value:usd(usage.allowance_nano),helper:'Includes reserved work and Voice allowance'},
    {key:'monthly',label:'Monthly budget',value:limitNano?usd(limitNano):'Off',helper:limitNano?(limits.enforce_monthly?'Enforced':'Alerts only'):null},
   ]}/>
  {alert!==null&&<div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
   <Badge tone={alert===90?'danger':'warning'}>{alert}% budget alert</Badge>
   <span>{Math.floor(ratio*100)}% of the monthly FeedX allowance is in use. {limits.enforce_monthly?'Enforcement is on.':'Alerts only.'}</span>
  </div>}
  <p className="text-xs text-text-secondary">Voice admission allocates $0.15 per connected minute. Active connections reserve their full duration. Provider estimates, credit and billing are independent of this allowance.</p>
  {!environment&&<p className="text-xs text-text-secondary">New costs are split across the employee’s organization memberships at admission. Earlier usage without attribution remains in the Staging total.</p>}
  {message&&<p role="status" className="text-sm text-text-secondary">{message}</p>}
  {!draft?<button className="btn-secondary" type="button" onClick={edit}>Edit usage budget</button>:
   <form className="space-y-3" onSubmit={save}>
    <div className="grid gap-3 sm:grid-cols-2">
     <AdminFormField label="Monthly budget in USD" helper="Leave blank to turn the budget off. Alerts appear at 70% and 90%.">
      <input className="control" type="number" min="0.01" max="1000000" step="0.01" value={draft.dollars} disabled={saving}
       onChange={e=>setDraft({...draft,dollars:e.target.value,enforce:e.target.value!==''&&draft.enforce})}/>
     </AdminFormField>
     <label className="flex items-center gap-2 text-sm">
      <input className="admin-checkbox" type="checkbox" disabled={saving||draft.dollars===''} checked={draft.enforce}
       onChange={e=>setDraft({...draft,enforce:e.target.checked})}/>
      Block new work when the monthly allowance is exhausted
     </label>
    </div>
    {environment&&<details className="space-y-2">
     <summary className="cursor-pointer text-sm font-medium">Optional daily limits</summary>
     <p className="text-xs text-text-secondary">Blank means off. Daily limits reset at 08:00 Malaysia time.</p>
     <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{dailyFields.map(([key,label])=>
      <AdminFormField key={key} label={label}>
       <input className="control" type="number" min="1" max={key.endsWith('_tokens')?100000000:1000000} step="1"
        placeholder="Off" disabled={saving} value={draft.daily[key]}
        onChange={e=>setDraft({...draft,daily:{...draft.daily,[key]:e.target.value}})}/>
      </AdminFormField>)}</div>
    </details>}
    {saveError&&<p role="alert" className="text-sm text-rose-700">{saveError}</p>}
    <div className="flex flex-wrap justify-end gap-2">
     <button className="btn-secondary" type="button" disabled={saving} onClick={()=>setDraft(null)}>Cancel</button>
     <button className="btn-primary" type="submit" disabled={saving}>Save usage budget</button>
    </div>
   </form>}
 </section>;
}
