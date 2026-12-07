import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { projectReport, reportPrefix, reportRows } from './reportProjection.js';
import { depthText } from './useAssistantBridge.js';
import AnalyzeWithAI from './AnalyzeWithAI.jsx';
import { assistantCall } from './nativeAssistantService.js';
vi.mock('./assistantEnvironment.js',()=>({ASSISTANT_STAGING_ALLOWED:true}));
vi.mock('./nativeAssistantService.js',()=>({assistantCall:vi.fn()}));
const created_at='2026-06-02T10:00:00Z';
const item = {capability:'read_purchase_comparison',outlet:{name:'Market'},year:2026,currency:'MYR',
  requested_scope:{mode:'supplier_year'},monthly_totals:[{month:1,entry_count:1,amount:0},{month:2,entry_count:0,amount:null}],
  recorded_total:0,category_breakdown:[{category_name:'Produce',amount:0}],rows:[{supplier_name:'Farm',amount:0}]};
const base = {id:'a',created_at,state:'completed',seq:1,prompt:reportPrefix+'Review Market in 2026',reply:'Recorded zero [1]',evidence:{items:[item]}};
const auth = {user:{id:'actor'},session:{},hasPermission:permission=>permission==='reports.export'};
afterEach(()=>{cleanup();vi.resetAllMocks();});

it('separates missing months from recorded zero and carries scope into A4 without private metadata',()=>{
  const report = projectReport(base);
  expect(report.coverage).toBe('Partial evidence');
  expect(report.sources[0].series[0].data).toEqual([0,null]);
  const exported = JSON.stringify(reportRows(report,'Source data changed'));
  expect(exported).toContain('Market · 2026');
  expect(exported).toContain('Source data changed');
  expect(exported).toContain('Produce');
  expect(exported).toMatch(/0\.00.*Feb Unavailable/);
  expect(exported).not.toContain('read_purchase_comparison');
  expect(projectReport({...base,scope_withheld:true})).toBe(null);
  expect(projectReport({...base,evidence:null}).coverage).toBe('No verified business sources');
});
it('qualifies incomplete financials and preserves inventory-adjusted COGS coverage',()=>{
  const evidence = {items:[{capability:'read_operational_financials',
    report:{period:{year:2026,month:1},financials:{revenue:{presence:'missing',amount:0}}},
    metric_evidence:[{metric:'inventory_adjusted_cogs',status:'unpublished',value:0,period:{year:2026,month:1}}]}]};
  const {sources,coverage}=projectReport({...base,evidence});
  expect(coverage).toBe('Partial evidence');
  expect(sources[0].values.map(v=>v.value)).toEqual(['Missing','Unpublished']);
});
it('uses a bounded text-only depth hint and keeps automatic prompts unmodified',()=>{
  expect(depthText('Why?', 'Auto')).toBe('Why?');
  expect(depthText('Why?', 'Deep')).toBe('Deep · Why?');
  expect(depthText('Why?', 'Report')).toBe(reportPrefix+'Why?');
  expect(()=>depthText('a'.repeat(2000),'Standard')).toThrow();
});
it('starts one conversation, creates a version on regeneration, investigates in the same thread and fences changed identity',async()=>{
  const turns = [];
  assistantCall.mockImplementation(async(action,args)=>{
    if(action==='session_new') return {session_id:'session'};
    if(action==='begin') {
      const id=String(turns.length+1);
      turns.push({...base,seq:turns.length+1,id,prompt:args.text,reply:'Finding '+id});
      return {turn_id:id,state:'pending'};
    }
    if(action==='respond') return turns.at(-1);
    if(action==='history') return {turns:[...turns],session_id:'session'};
    if(action==='report_freshness') return {status:'changed'};
    throw new Error(action);
  });
  const view=render(<AnalyzeWithAI auth={auth} objective="Review Market in 2026"/>);
  fireEvent.click(screen.getByText('Analyze with AI'));
  fireEvent.click(await screen.findByText('Generate report'));
  await screen.findByText('Finding 1');
  await screen.findByText(/Source data changed/);
  fireEvent.click(screen.getByText('Regenerate'));
  await screen.findByText('Finding 2');
  fireEvent.change(screen.getByRole('textbox',{name:'Investigate a finding'}),{target:{value:'Why?'}});
  fireEvent.click(screen.getByText('Continue investigation'));
  await screen.findByText('Finding 3');
  expect(turns.map(t=>t.prompt)).toEqual([base.prompt,base.prompt,'Continue investigation · Why?']);
  const requests=assistantCall.mock.calls.filter(([name])=>name==='begin').map(([,a])=>a);
  expect(requests.every(a=>a.session_id==='session')).toBe(true);
  expect(new Set(requests.map(r=>r.request_id)).size).toBe(3);
  expect(assistantCall.mock.calls.filter(([name])=>name==='session_new')).toHaveLength(1);
  view.rerender(<AnalyzeWithAI auth={{...auth,user:{id:'other'}}}/>);
  expect(screen.queryByText('Finding 3')).toBe(null);
});
it('reopens history and rechecks access before PDF preview without requesting a model',async()=>{
  assistantCall.mockImplementation(async(action,args)=>{
    if(action==='session_list') return {sessions:[{id:'session',title:'Saved report',last_activity_at:created_at}]};
    if(action==='history') return {session_id:'session',turns:[args.before_seq?{...base,scope_withheld:true}:base]};
    if(action==='report_freshness') return {status:'unknown'};
    if(action==='report_export') {expect(args).toEqual({session_id:'session',turn_id:'a',before_seq:2});return {allowed:false};}
    throw new Error(action);
  });
  render(<AnalyzeWithAI auth={auth}/>);
  fireEvent.click(screen.getByText('Analyze with AI'));
  fireEvent.click(await screen.findByText('Report history'));
  fireEvent.click(await screen.findByText('Saved report'));
  await screen.findByText('Recorded zero [1]');
  await waitFor(()=>expect(screen.getByText('Print / Export').disabled).toBe(false));
  fireEvent.click(screen.getByText('Print / Export'));
  await screen.findByText(/unavailable under your current access/);
  expect(screen.queryByText('Recorded zero [1]')).toBe(null);
  expect(assistantCall.mock.calls.some(([name])=>name==='begin')).toBe(false);
});

it('exports the verified expense total and its grain without inventing transactions',()=>{
 const evidence={capability:'read_operating_expenses',total_amount:10000,recorded_months:1,requested_scope:{month:'2026-01-01'}};
 const report=projectReport({...base,evidence});
 expect(report.sources[0].values[0].value).toMatch(/10,000\.00/);
 expect(JSON.stringify(reportRows(report,'Checked'))).toContain('Monthly totals only');
});

it('sends visible context once on Ask and keeps ordinary follow-ups in the private thread',async()=>{
 const turns=[];
 assistantCall.mockImplementation(async(action,args)=>{
  if(action==='status')return {runtime:{ready:true,capabilities:[{kind:'READ',availability:'connected',related_module_ids:['equipment']}]}};
  if(action==='session_new')return {session_id:'qa'};
  if(action==='begin'){
   expect(args.session_id).toBe('qa');
   const seq=turns.length+1;
   turns.push({...base,id:String(seq),seq,prompt:args.text,reply:'Answer '+seq});
   return {turn_id:String(seq),state:'pending'};
  }
  if(action==='respond')return turns.at(-1);
  if(action==='history')return {turns:[...turns],session_id:'qa'};
  throw new Error(action);
 });
 render(<AnalyzeWithAI auth={auth} moduleId="equipment" context={{Source:'Equipment',Outlet:'Market'}} objective="What changed?"/>);
 fireEvent.click(await screen.findByText('Analyze with AI'));
 fireEvent.click(await screen.findByText('Send question'));
 await screen.findByText('Answer 1');
 fireEvent.change(screen.getByRole('textbox',{name:'Investigate a finding'}),{target:{value:'What else?'}});
 fireEvent.click(screen.getByText('Continue investigation'));
 await screen.findByText('Answer 2');
 expect(turns.map(t=>t.prompt)).toEqual(['Source · Equipment | Outlet · Market\nWhat changed?','What else?']);
 expect(screen.queryByText('Print / Export')).toBeNull();
});
it('hides contextual analysis when supplementary knowledge authority is denied',async()=>{
 assistantCall.mockResolvedValue({runtime:{ready:true,capabilities:[{module_id:'docs',kind:'READ',availability:'connected',knowledge:{availability:'denied'}}]}});
 render(<AnalyzeWithAI auth={auth} moduleId="docs" context={{Source:'Documents'}}/>);
 await waitFor(()=>expect(assistantCall).toHaveBeenCalled());
 expect(screen.queryByText('Analyze with AI')).toBeNull();
});

it('checks the financial owner for monthly review independently of product report access',async()=>{
 assistantCall.mockResolvedValue({runtime:{ready:true,capabilities:[{id:'read_operational_financials',module_id:'finance_overview',kind:'READ',availability:'connected'}]}});
 render(<AnalyzeWithAI auth={auth} resourceId="read_operational_financials" context={{Source:'Monthly review'}}/>);
 expect(await screen.findByText('Analyze with AI')).toBeTruthy();
});
