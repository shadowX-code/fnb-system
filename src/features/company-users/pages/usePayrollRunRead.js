import { useCallback, useEffect, useRef, useState } from "react";
import { payrollService } from "../../../services/payrollService.js";

export function mergePayrollRunSummary(summary, previous = new Map()) {
  const changed = new Map(summary.changed_rows.map(row => [row.employee_id,row]));
  const rows = new Map(summary.employee_ids.map(id => [id,changed.get(id) || previous.get(id)]));
  if ([...rows.values()].some(row => !row)) throw new Error('Payroll Summary could not be reconciled. Retry to reload the Run.');
  const ordered = [...rows.values()];
  return {rows, data:{summary:true, totals:summary.totals, readiness:summary.readiness,
    fingerprints:Object.fromEntries(ordered.map(row=>[row.employee_id,row.fingerprint])),
    hasElapsedTimeToSync:summary.has_elapsed_time_to_sync,
    preparation:{...summary.preparation,results:ordered.map(row=>row.preparation)},
    calculation:{results:ordered.flatMap(row=>row.calculation ? [row.calculation] : []),
      adjustments:ordered.flatMap(row=>row.adjustments.map(adjustment=>({...adjustment,employee_id:row.employee_id})))},
    statutory:{results:ordered.flatMap(row=>row.statutory ? [row.statutory] : [])},
    pcb:{results:ordered.flatMap(row=>row.pcb ? [row.pcb] : [])},
  }};
}

function staleAmounts(data, employeeId) {
  if (!data) return null;
  const stale = projection => projection && {...projection,results:projection.results?.map(row =>
    employeeId == null || row.employee_id === employeeId ? {...row,is_stale:true} : row)};
  return {...data,totals:undefined,calculation:stale(data.calculation),statutory:stale(data.statutory)};
}

// Fingerprints/readiness and every amount remain server-owned. Only open-run
// orchestration belongs here; failed commands wait for an explicit retry.
export function usePayrollRunRead(run, revision, enabled = true, canManage = false, canPrepareTime = false, initialEntry) {
  const [state, setState] = useState(null);
  const generation = useRef(0);
  const activeRefresh = useRef(null);
  const failures = useRef(new Map());
  const inFlight = useRef(new Map());
  const timeReviewActive = useRef(false);
  const reviewRefreshPending = useRef(false);
  const sync = useRef(new Map());
  const dirtyEmployees = useRef(new Set());
  const summaryCache = useRef(null);
  const prepareTime = useRef(canPrepareTime);
  prepareTime.current = canPrepareTime;
  const key = run?.id ? `${run.id}:${run.status}` : "";
  const recalculateEmployee = useCallback(async id => {
    const workKey = `${key}:${id}`;
    failures.current.delete(workKey);
    let command = inFlight.current.get(workKey);
    if (!command) {
      command = payrollService.recalculateEmployee(run.id, id);
      inFlight.current.set(workKey, command);
    }
    try { return await command; }
    catch (cause) {
      const message = cause.message || 'Unable to calculate Payroll.';
      failures.current.set(workKey, message);
      setState(previous => previous?.key === key ? {...previous, calculationErrors: {...previous.calculationErrors, [id]: message}} : previous);
      throw cause;
    }
    finally { if (inFlight.current.get(workKey) === command) inFlight.current.delete(workKey); }
  }, [key]);
  const refresh = useCallback(async ({ retryEmployeeId, skipAutomatic = false, retryTimeSync = false, throwOnError = false } = {}) => {
    if (timeReviewActive.current) { reviewRefreshPending.current = true; return null; }
    const request = ++generation.current;
    if (!enabled || !key) { setState(null); return null; }
    const refreshToken = { key, request };
    activeRefresh.current = refreshToken;
    setState(previous => previous?.key === key ? {...previous,calculating:true} : previous);
    const read = async () => {
      const pendingEntry = initialEntry?.current;
      let firstData;
      if (pendingEntry && pendingEntry.runId !== run.id) initialEntry.current = null;
      if (pendingEntry?.runId === run.id) {
        const entry = await pendingEntry.response;
        if (generation.current !== request) return null;
        initialEntry.current = null;
        if (entry?.run_id === run.id && entry.status === run.status) firstData = entry.data;
      }
      if (["finalized", "paid"].includes(run.status)) return firstData ?? payrollService.readFinalizedRecord(run.id);
      const previous = summaryCache.current?.key === key ? summaryCache.current.rows : new Map();
      const known = Object.fromEntries([...previous].map(([id,row])=>[id,row.fingerprint]));
      const summary = firstData ?? await payrollService.readRunSummary(run.id,known);
      if (generation.current !== request) return null;
      if (summary.run_id !== run.id) throw new Error('Unexpected Payroll Run. Retry to reload the Summary.');
      const next = mergePayrollRunSummary(summary,previous);
      summaryCache.current = {key,...next};
      return next.data;
    };
    try {
      // Coalesce the sequence before expensive run projections. Each command
      // validates current canonical fingerprints and open-run authority again.
      if (canManage && !skipAutomatic && ['draft','review_required'].includes(run.status)) {
        for (const id of dirtyEmployees.current) {
          if (!failures.current.has(`${key}:${id}`) || retryEmployeeId === id) {
            try { await recalculateEmployee(id); dirtyEmployees.current.delete(id); }
            catch { /* Keep stale and expose the existing recovery action. */ }
          }
        }
      }
      let data = await read();
      if (generation.current !== request) return null;
      if (retryEmployeeId) failures.current.delete(`${key}:${retryEmployeeId}`);
      const errors = Object.fromEntries([...dirtyEmployees.current].filter(id => failures.current.has(`${key}:${id}`)).map(id => [id,failures.current.get(`${key}:${id}`)]));
      const needsSync = data.hasElapsedTimeToSync;
      if (data.readiness?.time?.unreconciled === 0 && sync.current.get(key)?.error) sync.current.delete(key);
      if (!skipAutomatic && (prepareTime.current || retryTimeSync) && needsSync &&
        ['draft','review_required'].includes(run.status) && !run.foundation_only) {
        let attempt = sync.current.get(key);
        if (!attempt || (retryTimeSync && !attempt.command) || (!attempt.command && !attempt.error)) {
          attempt = {};
          attempt.command = payrollService.prepareRunTime(run.id)
            .then(summary => { attempt.summary = summary; })
            .catch(error => { attempt.error = error; })
            .finally(() => { attempt.command = null; });
          sync.current.set(key, attempt);
        }
        await attempt.command;
        if (generation.current !== request) return null;
        if (!attempt.error) data = await read();
        if (generation.current !== request) return null;
      }
      const attempted = new Set();
      if (canManage && !skipAutomatic && ["draft", "review_required"].includes(run.status) && !run.foundation_only) {
        setState({ key, data, calculating: true });
        for (const member of data.preparation?.results || []) {
          if (generation.current !== request) return null;
          const id = member.employee_id;
          const calculation = data.calculation?.results?.find(row => row.employee_id === id);
          const statutory = data.statutory?.results?.find(row => row.employee_id === id);
          const workKey = `${key}:${id}`;
          if (!calculation || !statutory || calculation.is_stale || statutory.is_stale) {
            if (!failures.current.has(workKey)) {
              attempted.add(id);
              try { await recalculateEmployee(id); }
              catch { /* Recovery is explicit; the shared command retains its error. */ }
            }
            if (failures.current.has(workKey)) errors[id] = failures.current.get(workKey);
          } else failures.current.delete(workKey);
        }
        if (attempted.size && generation.current === request) data = await read();
      }
      if (generation.current !== request) return null;
      for (const member of data.preparation?.results || []) {
        const id = member.employee_id;
        const calculation = data.calculation?.results?.find(row => row.employee_id === id);
        const statutory = data.statutory?.results?.find(row => row.employee_id === id);
        if (calculation && statutory && !calculation.is_stale && !statutory.is_stale) {
          failures.current.delete(`${key}:${id}`); delete errors[id];
        } else if (attempted.has(id) && !failures.current.has(`${key}:${id}`)) {
          const message = 'Inputs changed during calculation. Retry Calculation to use the latest evidence.';
          failures.current.set(`${key}:${id}`, message); errors[id] = message;
        }
      }
      setState({ key, data, calculationErrors: errors }); return data;
    } catch (error) {
      if (generation.current !== request) return null;
      summaryCache.current = null;
      setState(previous => ({ ...previous, key, data: previous?.key === key && previous.data?.summary ? staleAmounts(previous.data) : previous?.key === key ? previous.data : null, calculating:false, error,
        calculationErrors:Object.fromEntries([...failures.current].filter(([workKey])=>workKey.startsWith(`${key}:`)).map(([workKey,message])=>[workKey.slice(key.length+1),message])) }));
      if (throwOnError) throw error;
      return null;
    } finally {
      if (activeRefresh.current === refreshToken) activeRefresh.current = null;
    }
  }, [enabled, key, canManage, run?.foundation_only, recalculateEmployee, initialEntry]);
  const setTimeReviewActive = useCallback(active => {
    timeReviewActive.current = active;
    if (active) {
      reviewRefreshPending.current ||= activeRefresh.current?.request === generation.current;
      ++generation.current;
      setState(previous => previous ? {...previous, calculating:false} : previous);
    } else {
      const pending = reviewRefreshPending.current;
      reviewRefreshPending.current = false;
      return pending;
    }
  }, []);
  const invalidateEmployee = useCallback((id, { calculationSaved = false } = {}) => {
    if (calculationSaved) dirtyEmployees.current.delete(id);
    else dirtyEmployees.current.add(id);
    failures.current.delete(`${key}:${id}`);
    setState(previous => previous?.key === key ? {...previous, data: staleAmounts(previous.data,id)} : previous);
  }, [key]);
  useEffect(() => { timeReviewActive.current = false; reviewRefreshPending.current = false; dirtyEmployees.current.clear(); }, [key]);
  useEffect(() => { refresh(); return () => { ++generation.current; }; }, [refresh, revision]);
  useEffect(() => {
    if (canPrepareTime && summaryCache.current?.key === key && summaryCache.current.data.hasElapsedTimeToSync &&
      activeRefresh.current?.request !== generation.current) refresh();
  }, [canPrepareTime, key, refresh]);
  useEffect(() => {
    const onFocus = () => {
      if (activeRefresh.current?.key !== key || activeRefresh.current.request !== generation.current) refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [key, refresh]);
  return { data: state?.key === key ? state.data : null, error: state?.key === key ? state.error ?? null : null,
    calculating: state?.key === key && state.calculating === true,
    calculationErrors: state?.key === key ? state.calculationErrors || {} : {},
    timeSyncError: sync.current.get(key)?.error,
    timeSyncSummary: sync.current.get(key)?.summary,
    retryTimeSync: () => refresh({ retryTimeSync: true, throwOnError: true }),
    retryCalculation: employeeId => refresh({ retryEmployeeId: employeeId }), recalculateEmployee, refresh,
    setTimeReviewActive, invalidateEmployee };
}
