import { useSyncExternalStore } from 'react';

let latest=null;
const listeners=new Set();
const subscribe=listener=>{listeners.add(listener);return ()=>listeners.delete(listener);};
const empty=()=>null;

export function investigationProgress(turn){
 const record=turn?.evidence?.investigation;
 if(turn?.scope_withheld||record?.version!==2||!Array.isArray(record.steps)||
   !['running','complete','partial','unavailable'].includes(record.status))return null;
 const reads=record.steps.filter(step=>Number.isSafeInteger(step.evidence_id)&&step.evidence_id>0).length;
 return {status:record.status,steps:Math.min(7,record.steps.length),sources:Math.min(5,reads)};
}

// Network gets the active browser's own process counts, without prompts,
// routes, records, private conversation IDs or unverified workspace attribution.
export function observeInvestigation(userId,turn){
 const progress=investigationProgress(turn);
 if(!progress&&latest?.userId!==userId)return null;
 const existing=latest?.progress;
 if(progress&&latest?.userId===userId&&existing&&
   progress.status===existing.status&&progress.steps===existing.steps&&progress.sources===existing.sources)return progress;
 latest=progress?{userId,progress,observedAt:Date.now()}:null;
 for(const listener of listeners)listener();
 return progress;
}

export function useInvestigationActivity(userId){
 return useSyncExternalStore(subscribe,()=>latest?.userId===userId?latest:null,empty);
}
