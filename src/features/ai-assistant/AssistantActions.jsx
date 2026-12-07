import {useEffect,useState} from 'react';
import Drawer from '../../components/ui/Drawer.jsx';
import {assistantCall} from './nativeAssistantService.js';
export default function AssistantActions({sessionId,onClose}){
 const [loading,setLoading]=useState(Boolean(sessionId));
 const [items,setItems]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[review,setReview]=useState(null);
 async function load(){if(!sessionId)return;const r=await assistantCall('action_list',{session_id:sessionId});setItems(r.intents);}
 useEffect(()=>{let alive=true;if(sessionId)assistantCall('action_list',{session_id:sessionId}).then(r=>{if(alive)setItems(r.intents);}).catch(e=>{if(alive)setError(e.message);}).finally(()=>{if(alive)setLoading(false);});return()=>{alive=false;};},[sessionId]);
 async function act(item,confirm){setBusy(true);setError('');try{await assistantCall(confirm?'action_confirm':'action_cancel',{intent_id:item.id,...confirm?{fingerprint:item.fingerprint}:{}});setReview(null);await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <Drawer eyebrow="AI Assistant" title="Pending actions" description="Review the exact draft before confirming. No publishing or approval." onClose={onClose} width="md">
 {error&&<p role="alert">{error}</p>}{loading&&<p role="status">Checking for pending actions…</p>}
 {!loading&&!error&&!items.length&&<div className="space-y-2 rounded-xl border border-border p-5"><h3 className="font-semibold">No pending actions</h3><p className="text-sm text-text-secondary">No action previews in this conversation.</p></div>}
 {items.map(item=><section key={item.id} className="mb-3 space-y-3 break-words rounded-xl border border-border p-4"><h3 className="font-semibold">{item.arguments.title}</h3><p className="whitespace-pre-wrap text-sm">{item.arguments.caption}</p><p className="text-xs text-text-secondary">Brand {item.arguments.brand_id} · {item.state} · Expires {new Date(item.expires_at).toLocaleString()}</p>
 {item.state==='preview'&&<div className="flex flex-wrap gap-2"><button className="btn-secondary" disabled={busy} onClick={()=>setReview(item.id)}>Review confirmation</button><button className="btn-ghost" disabled={busy} onClick={()=>act(item,false)}>Cancel</button></div>}
 {review===item.id&&<div className="space-y-3 border-t border-border pt-3" role="group" aria-label="Confirm draft creation"><p>{item.operation==='prepare_marketing_caption'?'Save this inactive caption template in the shown brand? It will not be activated or sent.':'Create this text-only Facebook draft in the shown brand? It will not be scheduled or published.'}</p><button className="btn-primary" disabled={busy} onClick={()=>act(item,true)}>{item.operation==='prepare_marketing_caption'?'Confirm save template':'Confirm create draft'}</button></div>}
 {item.state==='executed'&&<p role="status">{item.operation==='prepare_marketing_caption'?'Inactive caption template saved. Review it in the caption library.':'Draft created. Review it in Content Calendar.'}</p>}
 </section>)}
 </Drawer>;
}
