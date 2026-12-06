import {it,expect} from 'vitest';
import {businessCapabilities,createBusinessDispatcher} from '../../../supabase/functions/native-assistant/business.js';
import {governanceCoverage} from '../../../supabase/functions/native-assistant/coverage.js';
import {capabilityInventory,filterCapabilityInventory} from './assistantCapabilityPresentation.js';
import {enabledOperations,governingRows,summarize,verification} from './assistantGovernance.js';

const operations=businessCapabilities({},{});
const config={capability_connections:Object.fromEntries(operations.map(op=>[op.id,true]))};
const access={factory:true,permissions:Object.fromEntries(operations.map(op=>[op.permission,true]))};
const caller=data=>({rpc:name=>{expect(name).toBe('assistant_coverage_evidence');return {abortSignal:()=>({data})};}});
const id='read_factory_raw_catalogue';
const observed={at:'2026-12-06T12:00:00Z',outcome:'verified_zero',investigation:'partial'};
it('counts shared policies once and separates semantics from metered observations',async()=>{
 const caps=businessCapabilities(config,access);
 const coverage=await governanceCoverage(caps,caller({[id]:observed}));
 const rows=governingRows(capabilityInventory(caps),coverage);
 const totals=summarize(rows);
 expect(totals.modules).toBe(137);
 expect(totals.reads).toBe(operations.filter(c=>c.kind==='READ').length);
 expect(totals.enabledReads).toBe(totals.reads);
 expect(rows.reduce((n,r)=>n+r.enabled.length,0)).toBeGreaterThan(totals.enabledReads);
 expect(totals.measured).toBeGreaterThan(totals.live);
 expect(filterCapabilityInventory(rows,{live:'checked'}).map(r=>r.id)).toContain('factory_raw_inventory');
 expect(verification({...observed,outcome:'missing_data'})).toBe('limited');
 expect(verification({...observed,outcome:'query_failed'})).toBe('failed');
 expect(verification({...observed,at:'invalid'})).toBe('unseen');
});
it('drops live evidence on permission loss and fails closed on unavailable trace history',async()=>{
 const caps=businessCapabilities(config,{});
 const coverage=await governanceCoverage(caps,caller({[id]:observed}));
 expect(coverage.details[id].trace).toBeNull();
 const rows=governingRows(capabilityInventory(caps),coverage);
 expect(rows.find(r=>r.id==='factory_raw_inventory').access).toBe('denied');
 expect(filterCapabilityInventory(rows,{live:'unseen'})).toHaveLength(0);
 expect((await governanceCoverage(caps,caller(null))).historyAvailable).toBe(false);
 expect(summarize(governingRows(capabilityInventory(),null,false)).gaps).toBe(0);
});
it('orders actionable exceptions before exposure, omits empty results and preserves reference positions',()=>{
 const dispatcher=createBusinessDispatcher({config,access});
 const items=[{capability:'read_recruitment_openings',requested_scope:{mode:'summary'},requisition_status:{open:4}},
  {capability:id,requested_scope:{status:'active'},out_of_stock_count:2,low_stock_count:1}];
 const checks=dispatcher.reviewPriorities([...items,...items]);
 expect(checks).toHaveLength(2);
 expect(checks[0]).toMatch(/out of stock.*\[2\]/);
 expect(checks[1]).toMatch(/requisitions.*\[1\]/);
 expect(dispatcher.reviewPriorities([{...items[1],low_stock_count:null}])).toEqual([]);
 expect(dispatcher.investigationSources('What should we check across all teams?').population_summaries).toContain(id);
});

it('counts resource capabilities once without manufacturing live evidence',async()=>{
 const caps=businessCapabilities(config,access);
 const coverage=await governanceCoverage(caps,caller({}));
 const op=caps.find(c=>c.id==='read_recruitment_openings');
 expect(enabledOperations([op,op],coverage)).toEqual({group:1,rank:1,period_comparison:0,retrieve_text:0});
 expect(enabledOperations([op],{})).toBeNull();
 expect(coverage.details[op.id].trace).toBeNull();
 expect(coverage.details[op.id].resource.axes).toContain('status');
});
