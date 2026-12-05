# Payroll Admin performance audit

December 5, 2026 Malaysia time. Production investigation was read-only. The reference run was Idamans Food Industry, November 2026, Revision 1, with 11 employees and no unresolved population gaps.

## Production baseline

The edge timings below cover the preceding approximate 24 hours across Production. They include database execution and origin overhead. They exclude browser render time and are not all from the reference run.

| Admin workflow | Evidence | Samples | p50 / p95 |
| --- | --- | ---: | ---: |
| Overview, Profiles | Foundation read | 37 | 187 / 544 ms |
| Runs list | Run history | 17 | 1,941 / 2,868 ms |
| Prepare, Review, Finalize readiness | Run evidence read | 103 | 4,274 / 5,364 ms |
| Time Review | Payable-time decision save | 55 | 139 / 189 ms |
| Employee recalculation | Employee recalculation RPC | 26 | 735 / 1,950 ms |
| Public holiday | Employee PH read | 35 | 343 / 1,667 ms |
| Public holiday | Treatment preview | 1 | 364 ms |
| Evidence Sync | Prepare time command | 4 | 578 / 1,275 ms |
| Compensation | Initial setup / employer-pay confirmation | 6 / 1 | 16 / 36 ms for setup, 41 ms for confirmation |
| Statutory setup | Statutory read | 6 | 23 / 33 ms |
| PCB, adjustments, actual finalization | No representative retained timings | — | — |
| Payslip preview | One payslip-related POST, without PDF transfer or render timing | 1 | 40 ms for the request |

The reference run's bundled evidence RPC took 4,409 ms and returned 1,206,701 uncompressed JSON bytes. Separate probes put preparation at 1,866 ms, time readiness at 1,001 ms, time history at 214 ms, and foundation at 102 ms. These are separate calls and should not be added to estimate the bundled execution. The population `EXPLAIN (ANALYZE, BUFFERS)` took 148 ms and recorded 15,484 shared-buffer hits and zero shared reads. Production tracks top-level statements, so these probes do not establish nested SQL counts. No Payroll lock wait was seen in the activity sample.

One Production log sequence consistent with the Time Review code path included a 171 ms save, a 398 ms employee recalculation, a 5,157 ms Run evidence read, a 180 ms foundation read, and another 4,739 ms Run evidence read in approximately 11 seconds. The log did not identify the run or include browser paint timings.

## Ranked findings and changes

1. **A local change triggered two full evidence reads.** Employee-level Time Review, PH, PCB and adjustment refreshes ran the shared read and refreshed foundation data. The foundation revision triggered the shared read again. The active run now refreshes once for those employee-local changes when no additional sync or calculation work is necessary. An affected employee can be recalculated before that read. An overlapping focus refresh is suppressed, and superseded responses remain fenced. Company-wide changes still use their existing refresh path.
2. **Run access checks paid for the whole population for each employee.** Preparation and time-readiness authorization called the Run population function to look up a single employee. The shared dated membership query now accepts an employee filter and reuses the resolved employment evidence for the outlet check. It still uses the dated People resolver for open runs and frozen membership and workplace evidence for finalized or paid runs.
3. **Preparation repeated the full population-gap query.** Candidate screening now limits the per-date gap query to employees with employer-linked revisions. The nearest-authority rule still determines relevance. One gap scan supplies the global count, authorized detail rows and the period blocker. The browser also indexes calculation and statutory rows once when joining Review projections.
4. **Finalized Run header and table fetched the same snapshot.** The Staging browser trace showed two POSTs (55 ms and 53 ms) on the same two-employee view, excluding preflights. The finalized table and its bank indicators now reuse the Run's scoped reads. Bank data still comes from People and stays separate from frozen figures.

The existing recalculation sequence already selected missing or stale employee results. The sampled save did not recalculate the full run. All members still undergo freshness validation so employer-wide dependencies can invalidate all affected members. The bundled projection still reads complete evidence, including histories. The audited plan points to repeated computation in cached buffers, so the change adds no indexes or caching TTL.

## Matched Staging measurements

Tests ran in rollback-only transactions against identical data before and after the SQL change. Full-read fixtures include compensation and two attendance records per employee. JSON bytes are decoded payload size. With three to five samples per run, p95 is useful for comparison and unsuitable as a service-level estimate.

| Operation | Employees | Samples per phase | Before p50 / p95 | After p50 / p95 | Payload |
| --- | ---: | ---: | ---: | ---: | ---: |
| Complete Run evidence read | 11 | 5 | 2,159 / 2,261 ms | 650 / 664 ms | 161,689 B |
| Complete Run evidence read | 50 | 3 | 13,445 / 13,452 ms | 2,896 / 2,908 ms | 731,503 B |
| Complete Run evidence read, deployed schema | 100 | 3 | — | 7,184 / 7,196 ms | 1,462,164 B |
| Membership only, mixed-size population | 11 | 5 | 835 / 841 ms | 16 / 17 ms | Unchanged |
| Membership only, mixed-size population | 50 | 5 | 828 / 834 ms | 63 / 64 ms | Unchanged |
| Membership only, mixed-size population | 100 | 5 | 831 / 845 ms | 125 / 132 ms | Unchanged |
| Membership only, mixed-size population | 500 | 5 | 842 / 844 ms | 615 / 623 ms | Unchanged |
| One employee access check, 500-member fixture | 500 | 5 | 837 / 840 ms | 3.1 / 3.4 ms | Unchanged |
| Single employee recalculation, blocked-time path | 11 | 5 | 204 / 271 ms | 123 / 126 ms | 120 B |

Full-read evidence, statutory eligibility, calculation and readiness projections matched on the 11- and 50-person fixtures. The 100-person full read was measured on the optimized schema only. The 500-person tests measured membership and authorization only. The blocked-time recalculation is a timing sample and does not establish latency for a newly committed complete calculation. See `qa/payroll/payrollScopePerformance.sql` for fixture setup and measurement queries.

Authenticated Staging checks covered Overview, Profiles, Runs, Prepare, Time Review and return, Review, blocked Finalize, frozen run details and an issued payslip preview. On the one-employee QA draft, returning from Time Review issued one Run evidence POST (216 ms at origin) and no foundation reload. The Time Review approval remained visible, pending amounts stayed pending, and the issued document loaded from its frozen snapshot. The rollback-only transfer fixture verified employer-scoped attendance, explicit compensation confirmation and Evidence Sync under the existing guards. Fifty-seven focused tests passed. Two pre-existing assertions for PH and workplace copy were reproduced on the base and excluded from that run.

## Remaining limits

- The 11-person server read is below the 1–2 s initial-load goal. The 50- and 100-person server reads still exceed it. Browser network and render costs remain separate. The 300 ms warm Summary and 200 ms return-to-Summary targets need browser measurements. The observed save and employee recalculation RPCs meet their respective p95 targets at the server boundary only.
- Independent projections still repeat some per-date time, statutory and holiday evidence resolution. Payloads grow with retained evidence. Measure those nested operations and browser network costs on larger ready-to-calculate fixtures before changing API composition or data loading.
- Exact nested query counts, p95 browser rendering and lock contention under load are unmeasured. Retained telemetry did not establish PCB, adjustment, finalization or PDF-preview p95 values. A large Admin bundle was observed during the build. Its contribution to the reported warm-flow lag was not established.
