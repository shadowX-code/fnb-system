import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { payrollReviewRows, payrollReviewSummary } from "../payrollRunPresentation.js";
const mocks = vi.hoisted(() => ({ readTime: vi.fn(), prepareRunTime: vi.fn(), readPreparation: vi.fn(), readCalculation: vi.fn(), readStatutory: vi.fn(), recalculateEmployee: vi.fn(), readFinalizedRecord:vi.fn() }));
vi.mock("../../../../services/payrollService.js", () => ({ payrollService: {...mocks, readRunSummary: async id => {
 const [preparation,calculation,statutory,time]=await Promise.all([mocks.readPreparation(id),mocks.readCalculation(id),mocks.readStatutory(id),mocks.readTime(id)]);
 const changed_rows=(preparation?.results || []).map(row=>({employee_id:row.employee_id,preparation:row,adjustments:[],
   calculation:calculation?.results?.find(v=>v.employee_id===row.employee_id), statutory:statutory?.results?.find(v=>v.employee_id===row.employee_id)}));
 return {run_id:id,changed_rows,employee_ids:changed_rows.map(row=>row.employee_id),has_elapsed_time_to_sync:time?.some(row=>row.review_state?.state==='unreconciled') || false};
}} }));
import { mergePayrollRunSummary, usePayrollRunRead } from "../usePayrollRunRead.js";
afterEach(() => { cleanup(); vi.resetAllMocks(); });
it('settles a blocked Monthly recalculation to current review evidence without repeat retries or stale totals', async () => {
 let blocked=false;
 const pending={employee_id:'monthly',status:'review_required',is_stale:false,persistence_state:'blocked',
  gross_earnings:null,pre_statutory_pay:null,issues:['monthly_proration_jurisdiction_requires_review'],
  earning_groups:[{label:'Basic Salary',amount:1800},{label:'Unpaid Absence',amount:null}]};
 mocks.readPreparation.mockResolvedValue({results:[{employee_id:'monthly',projection:pending}]});
 mocks.readCalculation.mockImplementation(async()=>({results:[blocked?pending:{employee_id:'monthly',is_stale:true,gross_earnings:1740}]}));
 mocks.readStatutory.mockImplementation(async()=>({results:[{employee_id:'monthly',status:'review_required',is_stale:!blocked,net_pay:null}]}));
 mocks.recalculateEmployee.mockImplementation(async()=>{blocked=true;return {calculation:{created:0,blocked:1},statutory:{created:0,blocked:1}};});
 const {result}=renderHook(()=>usePayrollRunRead({id:'run',status:'draft'},null,true,true));
 await waitFor(()=>expect(result.current.data?.calculation.results[0].persistence_state).toBe('blocked'));
 expect(result.current.calculating).toBe(false);
 expect(result.current.calculationErrors).toEqual({});
 const rows=payrollReviewRows(result.current.data);
 expect(rows[0].result).toMatchObject({earningsAvailable:true,gross:null,net:null,status:'Needs Attention'});
 expect(rows[0].calculation.earning_groups[0]).toEqual({label:'Basic Salary',amount:1800});
 await act(()=>result.current.retryCalculation('monthly'));
 await act(()=>result.current.refresh());
 expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1);
 expect(result.current.calculationErrors).toEqual({});
});
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };

it("uses the matching initial deep-link result only once and revalidates later reads", async () => {
  const initialEntry = { current: { runId: "run", response: Promise.resolve({
    run_id: "run", status: "draft", data: {
      run_id: "run", employee_ids: ["one"],
      changed_rows: [{ employee_id: "one", preparation: { employee_id: "one" }, adjustments: [] }],
    },
  }) } };
  mocks.readPreparation.mockResolvedValue({ results: [{ employee_id: "two" }] });
  const { result } = renderHook(() => usePayrollRunRead({ id: "run", status: "draft" }, null, true, false, false, initialEntry));
  await waitFor(() => expect(result.current.data?.preparation.results[0].employee_id).toBe("one"));
  expect(mocks.readPreparation).not.toHaveBeenCalled();
  await act(() => result.current.refresh());
  expect(mocks.readPreparation).toHaveBeenCalledOnce();
  expect(result.current.data.preparation.results[0].employee_id).toBe("two");
});

it("uses the current frozen authority if a Run finalizes during the initial read", async () => {
  const initialEntry = { current: { runId: "run", response: Promise.resolve({
    run_id: "run", status: "draft", data: { run_id: "run" },
  }) } };
  mocks.readFinalizedRecord.mockResolvedValue({ results: [{ employee_id: "frozen" }] });
  const { result } = renderHook(() => usePayrollRunRead({ id: "run", status: "finalized" }, null, true, true, true, initialEntry));
  await waitFor(() => expect(result.current.data?.results[0].employee_id).toBe("frozen"));
  expect(mocks.readFinalizedRecord).toHaveBeenCalledOnce();
  expect(mocks.recalculateEmployee).not.toHaveBeenCalled();
  expect(mocks.prepareRunTime).not.toHaveBeenCalled();
});

it("ignores old Run success and failure after scope changes", async () => {
  const old = deferred();
  mocks.readPreparation.mockImplementation(id => id === "old" ? old.promise : Promise.resolve({results: [{employee_id:id}]}));
  mocks.readCalculation.mockResolvedValue({results: []}); mocks.readStatutory.mockResolvedValue({results: []});
  const {result,rerender} = renderHook(({id}) => usePayrollRunRead({id,status:"draft"}, null), {initialProps:{id:"old"}});
  rerender({id:"new"});
  await waitFor(() => expect(result.current.data?.preparation.results[0].employee_id).toBe("new"));
  await act(async () => { old.resolve({results:[{employee_id:"old"}]}); });
  expect(result.current.data.preparation.results[0].employee_id).toBe("new");
  const staleFailure = deferred(); mocks.readPreparation.mockReturnValueOnce(staleFailure.promise);
  rerender({id:"failing"}); rerender({id:"latest"});
  await waitFor(() => expect(result.current.data?.preparation.results[0].employee_id).toBe("latest"));
  await act(async () => { staleFailure.reject(new Error("old error")); });
  expect(result.current.error).toBeNull();
});

it("shares readiness/totals without inventing unresolved money or including employer shares in deductions", () => {
  const evidence={preparation:{results:[{employee_id:"one",projection:{status:"ready"},statutory_setup:{complete:true}}]},
    calculation:{results:[{employee_id:"one",status:"ready",gross_earnings:2000}]},
    statutory:{results:[{employee_id:"one",status:"ready",net_pay:1750,total_employer_cost:2300,non_statutory_deductions:30,lines:[{employee_amount:220,employer_amount:300}]}]}};
  expect(payrollReviewSummary(payrollReviewRows(evidence))).toMatchObject({employeeCount:1,readyCount:1,needCount:0,gross:2000,deductions:250,net:1750,employerCost:2300});
  evidence.statutory.results[0].is_stale=true;
  expect(payrollReviewSummary(payrollReviewRows(evidence))).toMatchObject({readyCount:0,needCount:1,deductions:null,net:null,employerCost:null});
  expect(payrollReviewSummary([]).net).toBeNull();
});


it('automatically calculates only missing/stale members, retains unresolved readiness and retries failure explicitly', async () => {
  const preparation={results:[{employee_id:'stale'},{employee_id:'missing'},{employee_id:'unresolved'},{employee_id:'current'}]};
  let refreshed=false;
  mocks.readPreparation.mockResolvedValue(preparation);
  mocks.readCalculation.mockImplementation(async()=>({results:[{employee_id:'stale',is_stale:!refreshed},...(refreshed?[{employee_id:'missing'}]:[]),{employee_id:'unresolved',status:'review_required',is_stale:false},{employee_id:'current',status:'ready',is_stale:false}]}));
  mocks.readStatutory.mockImplementation(async()=>({results:[{employee_id:'stale',is_stale:!refreshed},...(refreshed?[{employee_id:'missing'}]:[]),{employee_id:'unresolved',status:'review_required',is_stale:false},{employee_id:'current',is_stale:false}]}));
  mocks.recalculateEmployee.mockImplementation(async(run,id)=>{if(id==='missing')refreshed=true;});
  const {result}=renderHook(()=>usePayrollRunRead({id:'run',status:'draft'},null,true,true));
  await waitFor(()=>expect(result.current.calculating).toBe(false));
  expect(mocks.recalculateEmployee.mock.calls.map(call=>call[1])).toEqual(['stale','missing']);
  await act(()=>result.current.refresh());
  expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(2);
  refreshed=false;
  mocks.recalculateEmployee.mockRejectedValue(new Error('Calculation unavailable'));
  await act(()=>result.current.refresh());
  expect(result.current.calculationErrors.stale).toBe('Calculation unavailable');
  const count=mocks.recalculateEmployee.mock.calls.length;
  await act(()=>result.current.refresh());
  expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(count);
  mocks.recalculateEmployee.mockImplementation(async()=>{refreshed=true;});
  await act(()=>result.current.retryCalculation('stale'));
  expect(result.current.calculationErrors).toEqual({});
});

it('never automatically mutates finalized/paid/ready runs or view-only accounts',async()=>{
  mocks.readPreparation.mockResolvedValue({results:[{employee_id:'one'}]});
  mocks.readCalculation.mockResolvedValue({results:[]});mocks.readStatutory.mockResolvedValue({results:[]});
  mocks.readFinalizedRecord.mockResolvedValue({results:[{employee_id:'frozen'}]});
  const {result,rerender}=renderHook(({status,manage})=>usePayrollRunRead({id:'run',status},null,true,manage),{initialProps:{status:'finalized',manage:true}});
  await waitFor(()=>expect(result.current.data?.results[0].employee_id).toBe('frozen'));
  rerender({status:'paid',manage:true});
  await waitFor(()=>expect(mocks.readFinalizedRecord).toHaveBeenCalledTimes(2));
  rerender({status:'ready',manage:true});
  await waitFor(()=>expect(result.current.data?.preparation).toBeTruthy());
  rerender({status:'draft',manage:false});
  await act(()=>result.current.refresh());
  expect(mocks.recalculateEmployee).not.toHaveBeenCalled();
});

it('deduplicates overlapping refreshes and observes canonical input changes on focus',async()=>{
  const work=deferred(); let stale=true;
  mocks.readPreparation.mockResolvedValue({results:[{employee_id:'one'}]});
  mocks.readCalculation.mockImplementation(async()=>({results:[{employee_id:'one',is_stale:stale}]}));
  mocks.readStatutory.mockResolvedValue({results:[{employee_id:'one'}]});
  mocks.recalculateEmployee.mockImplementation(async()=>{await work.promise;stale=false;});
  const {result}=renderHook(()=>usePayrollRunRead({id:'run',status:'draft'},null,true,true));
  await waitFor(()=>expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1));
  let refresh;
  await act(async()=>{refresh=result.current.refresh();});
  await act(async()=>{work.resolve();await refresh;});
  expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1);
  await act(async()=>{window.dispatchEvent(new Event('focus'));});
  await waitFor(()=>expect(result.current.calculating).toBe(false));
  expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1);
});

it('does not start another evidence read on focus during an active refresh', async () => {
  const pending = deferred();
  mocks.readPreparation.mockReturnValueOnce(pending.promise).mockResolvedValue({results:[]});
  const {result} = renderHook(() => usePayrollRunRead({id:"run",status:"draft"},null));
  await waitFor(() => expect(mocks.readPreparation).toHaveBeenCalledTimes(1));
  act(() => window.dispatchEvent(new Event("focus")));
  expect(mocks.readPreparation).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve({results:[]}));
  expect(result.current.data).toBeTruthy();
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(mocks.readPreparation).toHaveBeenCalledTimes(2));
});

it('coalesces review decisions without reads or calculations until the queue closes', async () => {
 const ready={results:[{employee_id:'employee',status:'ready',is_stale:false}]};
 mocks.readPreparation.mockResolvedValue({results:[{employee_id:'employee'}]});
 mocks.readCalculation.mockResolvedValue(ready); mocks.readStatutory.mockResolvedValue(ready);
 mocks.recalculateEmployee.mockResolvedValue({});
 const {result}=renderHook(()=>usePayrollRunRead({id:'run',status:'draft'},0,true,true));
 await waitFor(()=>expect(result.current.data).toBeTruthy());
 mocks.readPreparation.mockClear(); mocks.readCalculation.mockClear(); mocks.readStatutory.mockClear();
 act(()=>{ result.current.setTimeReviewActive(true); result.current.invalidateEmployee('employee'); result.current.invalidateEmployee('employee'); });
 await act(async()=>{ await result.current.refresh(); window.dispatchEvent(new Event('focus')); });
 expect(mocks.readCalculation).not.toHaveBeenCalled(); expect(mocks.recalculateEmployee).not.toHaveBeenCalled();
 expect(result.current.data.calculation.results[0].is_stale).toBe(true);
 await act(async()=>{ result.current.setTimeReviewActive(false); await result.current.refresh(); });
 expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1);
 expect(mocks.recalculateEmployee.mock.invocationCallOrder[0]).toBeLessThan(mocks.readCalculation.mock.invocationCallOrder[0]);
});

 it('opens time review during an in-flight calculation without losing review context', async()=>{
  const command=deferred();
  mocks.readPreparation.mockResolvedValue({results:[{employee_id:'one'}]});
  mocks.readCalculation.mockResolvedValue({results:[{employee_id:'one',is_stale:true}]});
  mocks.readStatutory.mockResolvedValue({results:[{employee_id:'one',is_stale:true}]});
  mocks.recalculateEmployee.mockReturnValue(command.promise);
  const {result}=renderHook(()=>usePayrollRunRead({id:'run',status:'draft'},null,true,true));
  await waitFor(()=>expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1));
  act(()=>result.current.setTimeReviewActive(true));
  expect(result.current.calculating).toBe(false);
  await act(async()=>{command.resolve();});
  expect(result.current.data.preparation.results[0].employee_id).toBe('one');
 });

it("synchronizes elapsed evidence in Prepare before calculating, then leaves judgments pending", async () => {
  const source = {work_date:"2026-10-01", review_state:{required:true,state:"unreconciled"}};
  const summary = {synchronized:1,skipped:0,unresolved:1};
  let synced = false, calculated = false;
  mocks.readTime.mockImplementation(async () => [synced ? {...source,review_state:{required:true,state:"review_required"}} : source]);
  mocks.readPreparation.mockResolvedValue({results:[{employee_id:"qa"}]});
  mocks.readCalculation.mockImplementation(async () => ({results:calculated ? [{employee_id:"qa"}] : []}));
  mocks.readStatutory.mockImplementation(async () => ({results:calculated ? [{employee_id:"qa"}] : []}));
  mocks.prepareRunTime.mockImplementation(async () => {synced = true; return summary;});
  mocks.recalculateEmployee.mockImplementation(async () => {expect(synced).toBe(true); calculated = true;});
  const {result} = renderHook(() => usePayrollRunRead({id:"run",status:"draft"},null,true,true,true));
  await waitFor(() => expect(result.current.calculating).toBe(false));
  await waitFor(() => expect(result.current.data?.hasElapsedTimeToSync).toBe(false));
  expect(result.current.timeSyncSummary).toEqual(summary);
  await act(() => result.current.refresh());
  expect(mocks.prepareRunTime).toHaveBeenCalledExactlyOnceWith("run");
  expect(mocks.recalculateEmployee).toHaveBeenCalledTimes(1);
});

it('merges only changed rows, removes departed members and accepts server totals', () => {
  const row = id => ({employee_id:id,preparation:{employee_id:id},adjustments:[],fingerprint:`digest-${id}`});
  const unchanged = row('unchanged');
  const changed = row('changed');
  const response = {employee_ids:['unchanged','changed'],changed_rows:[changed],totals:{net:120}};
  const previous = new Map([['unchanged',unchanged],['changed',row('previous')],['departed',row('departed')]]);
  const next = mergePayrollRunSummary(response,previous);
  expect(next.rows.get('unchanged')).toBe(unchanged);
  expect(next.rows.get('changed')).toBe(changed);
  expect(next.rows.has('departed')).toBe(false);
  expect(next.data.totals).toEqual({net:120});
  expect(() => mergePayrollRunSummary(response)).toThrow(/could not be reconciled/);
});

it('reuses the same Summary while navigating between stages with no pending synchronization', async () => {
  mocks.readPreparation.mockResolvedValue({results:[]});
  const {result,rerender}=renderHook(({prepare})=>usePayrollRunRead({id:'run',status:'draft'},null,true,false,prepare),
    {initialProps:{prepare:false}});
  await waitFor(()=>expect(result.current.data?.summary).toBe(true));
  rerender({prepare:true});
  rerender({prepare:false});
  expect(mocks.readPreparation).toHaveBeenCalledTimes(1);
});

it("keeps a failed automatic sync visible and retries only on explicit recovery", async () => {
  mocks.readTime.mockResolvedValueOnce([{work_date:"2026-10-01",review_state:{state:"unreconciled"}}])
    .mockResolvedValueOnce([{work_date:"2026-10-01",review_state:{state:"unreconciled"}}])
    .mockResolvedValueOnce([{work_date:"2026-10-01",review_state:{state:"unreconciled"}}])
    .mockResolvedValue([]);
  mocks.readPreparation.mockResolvedValue({results:[]});
  mocks.prepareRunTime.mockRejectedValueOnce(new Error("Sync unavailable")).mockResolvedValueOnce({synchronized:1});
  const {result} = renderHook(() => usePayrollRunRead({id:"run",status:"draft"},null,true,false,true));
  await waitFor(() => expect(result.current.timeSyncError?.message).toBe("Sync unavailable"));
  await act(() => result.current.refresh());
  expect(mocks.prepareRunTime).toHaveBeenCalledTimes(1);
  await act(() => result.current.retryTimeSync());
  expect(mocks.prepareRunTime).toHaveBeenCalledTimes(2);
  expect(result.current.timeSyncError).toBeUndefined();
});

it("distinguishes a superseded refresh from a failed evidence read", async () => {
  mocks.readPreparation.mockResolvedValue({results:[]});
  const {result} = renderHook(() => usePayrollRunRead({id:"run",status:"draft"},null));
  await waitFor(() => expect(result.current.data).toBeTruthy());
  const earlier = deferred();
  mocks.readPreparation.mockReturnValueOnce(earlier.promise);
  await act(async () => {
    const requested = result.current.refresh({throwOnError:true});
    await result.current.refresh();
    earlier.resolve({results:[]});
    await expect(requested).resolves.toBeNull();
  });
  expect(result.current.error).toBeNull();
  expect(mocks.prepareRunTime).not.toHaveBeenCalled();

  const failure = new Error("Read unavailable");
  mocks.readPreparation.mockRejectedValueOnce(failure);
  await act(async () => {
    await expect(result.current.refresh({throwOnError:true})).rejects.toBe(failure);
  });
  expect(result.current.error).toBe(failure);
  expect(result.current.data).toBeTruthy();
});

it('refreshes Summary after a server-calculated PH confirmation without saving a second calculation', async () => {
  const employeeId = 'ph-employee';
  const member = { employee_id: employeeId, statutory_setup: { complete: true } };
  mocks.readPreparation.mockResolvedValue({ results: [{ ...member, projection: { status: 'ready' } }] });
  mocks.readCalculation.mockResolvedValue({ results: [{ employee_id: employeeId, status: 'ready', gross_earnings: 100 }] });
  mocks.readStatutory.mockResolvedValue({ results: [{ employee_id: employeeId, status: 'ready', net_pay: 100 }] });
  const { result } = renderHook(() => usePayrollRunRead({ id: 'run', status: 'draft' }, null, true, true));
  await waitFor(() => expect(result.current.data?.calculation.results[0].gross_earnings).toBe(100));
  act(() => {
    result.current.setTimeReviewActive(true);
    result.current.invalidateEmployee(employeeId);
  });
  mocks.readCalculation.mockResolvedValue({ results: [{ employee_id: employeeId, status: 'ready', gross_earnings: 140 }] });
  mocks.readStatutory.mockResolvedValue({ results: [{ employee_id: employeeId, status: 'ready', net_pay: 140 }] });
  await act(async () => {
    result.current.invalidateEmployee(employeeId, { calculationSaved: true });
    result.current.setTimeReviewActive(false);
    await result.current.refresh({ skipAutomatic: true });
  });
  expect(result.current.data.calculation.results[0].gross_earnings).toBe(140);
  await act(() => result.current.refresh());
  expect(mocks.recalculateEmployee).not.toHaveBeenCalled();
  expect(mocks.prepareRunTime).not.toHaveBeenCalled();
});
