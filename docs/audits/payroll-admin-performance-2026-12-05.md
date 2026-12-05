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

## Follow-up: single-employee recalculation and daily evidence

Read-only Production telemetry from the refreshed 24-hour window continued to identify the evidence read as the dominant request. The Run evidence RPC was 4,256 / 5,365 ms p50 / p95 over 109 calls. The save was 139 / 190 ms over 55 calls, employee recalculation 721 / 1,988 ms over 31 calls, Runs history 1,862 / 3,486 ms over 20 calls, foundation 187 / 660 ms over 39 calls, PH evidence 343 / 1,716 ms over 35 calls and Evidence Sync 586 / 1,397 ms over five calls. No representative PCB, adjustment or finalization POST appeared in the window. The prior payslip observation remains a single request, separate from PDF rendering.

Staging transaction-level function statistics showed 156 daily evidence resolutions in one read of the one-employee QA draft. Single-worker recalculation resolved full Run membership inside both the wage and statutory engines, even though each engine projected only the one worker. That also prolonged the interval for which the existing Run serialization lock was held. The command now resolves only the requested employee in both engines. Bulk and employer-wide validation retain their full scope.

Preparation reuses the dated employment evidence already resolved for membership. The time detail read uses one live source for both the workflow state and the source-change comparison. A day with no roster, clock or leave evidence returns its existing null result before calling holiday policy. The independent holiday-entitlement resolver and approval comparison semantics remain authoritative.

| Staging operation | Employees | Samples per phase | Before p50 / p95 | After p50 / p95 | Decoded response |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full evidence | 11 | 15 | 652 / 667 ms | 565 / 572 ms | 161,687 B |
| Full evidence | 50 | 3 | 2,918 / 2,987 ms | 2,471 / 2,523 ms | 731,509 B |
| Full evidence | 100 | 3 | 5,963 / 6,625 ms | 5,140 / 5,232 ms | 1,462,170 B |
| Recalculate one employee | 11 | 3 | 121 / 122 ms | 75 / 82 ms | 120 B |
| Recalculate one employee | 50 | 3 | 213 / 216 ms | 75 / 77 ms | 120 B |
| Recalculate one employee | 100 | 3 | 332 / 334 ms | 75 / 75 ms | 120 B |
| Recalculate one employee | 500 | 3 | 1,296 / 1,296 ms | 74 / 75 ms | 120 B |

Each row compares the same isolated fixtures against the previous Staging build and the follow-up SQL. Full-read projection hashes and payload size matched. The sparse evidence fixtures do not represent every roster pattern. In the timed 100-employee workload plus the one-employee historical QA control, paid-holiday resolver calls fell from 28,230 to 2,616 and dated employment resolver calls fell from 2,737 to 2,433. These are function call counts. The first 11-person sample had a slower tail. The 15-sample repeat improved at the median and p95. Larger full reads continue to exceed the target.

Recalculation samples used idempotent passes against an already calculated employee. All eight wage/statutory version IDs and fingerprints were unchanged, non-members were denied, and no peer acquired a version. The same product-level command still validates wage and statutory freshness and writes a new version only when needed. No new index, cache or RPC contract is part of the follow-up.

| Additional Staging workflow | Samples per phase | Before p50 / p95 | After p50 / p95 |
| --- | ---: | ---: | ---: |
| Time Review decision save, SQL | 22 | 6.70 / 9.11 ms | 6.98 / 8.47 ms |
| PCB confirmation, SQL | 6 | 8.23 / 10.57 ms | 7.91 / 10.33 ms |
| Adjustment save, SQL | 3 | 7.22 / 9.31 ms | 7.07 / 8.70 ms |
| Compensation change, SQL | 3 | 3.75 / 5.08 ms | 3.36 / 4.67 ms |
| Ready transition, SQL | 6 | 137 / 146 ms | 115 / 120 ms |
| Finalized transition, SQL | 6 | 151 / 157 ms | 128 / 133 ms |
| Warm navigation to Overview controls, browser automation wall time | 5 | 293 / 328 ms | 282 / 465 ms |
| Close Time Review to Employee Review visible, browser automation wall time | 5 | 286 / 455 ms | 286 / 384 ms |
| Issued payslip preview link available, browser automation wall time | 5 | — | 381 / 1,475 ms |

The SQL workflow checks used rollback-only QA records, including a before-scheme statutory period for PCB, adjustments and Finalize. The 22-decision replay verified append-only decisions, lost-response recovery, no duplicate audit entries, no calculation during save, and unchanged frozen history. The PCB and correction fixture verified exact totals, independently confirmed PCB per revision, preserved original snapshots and no payment. Existing Staging draft approval history and frozen calculation/statutory snapshot fingerprints matched before and after deployment. The new comparison helper is private. Fifty-nine focused tests passed with the two pre-existing copy assertions excluded.

Browser timings include automation and locator overhead on a one-employee draft or a two-employee frozen run. They measure when controls become available. They do not measure paint, completed evidence refresh or completed PDF rendering. The single initial-run open was 2.30 s before and 2.54 s after including navigation overhead. These samples establish neither the 300 ms warm nor the 200 ms return target. The next measured constraint is the full-run projection and its unchanged response size at 50 and 100 employees. A 500-person full projection was intentionally omitted from the shared Staging run. Single-employee calculation on a 500-person Run was exercised.

## Phase 2: Summary and on-demand evidence

The initial open-run request returns compact employee projections and server totals. It omits histories, calculation line inputs and audit trails. Employee Review and Time Review read one employee when opened. PH opens its existing read only when its section is expanded. An unchanged Time Review close does not refresh the Run. Mutations mark the affected employee and Run totals pending, recalculate as needed and reconcile the Summary from authoritative aggregates and changed rows. The server also returns any other employee row whose projection changed during that validation.

| Staging fixture | Full read bytes | Summary bytes | Unchanged refresh bytes | Full server p50 / p95 | Summary server p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 11 employees, 7 initial samples per phase | 161,687 | 18,900 | 1,269 | 566 / 661 ms | 532 / 553 ms |
| 50 employees, 4 initial samples per phase | 731,517 | 82,980 | 2,832 | 2,468 / 2,543 ms | 2,269 / 2,283 ms |
| 100 employees, 3 initial samples per phase | 1,462,164 | 165,134 | 4,836 | 4,953 / 5,100 ms | 4,392 / 4,627 ms |
| 500 employees, 1 sparse scale sample, without representative payroll inputs | 3,949,877 | 469,828 | 20,830 | 12,357 ms | 5,368 ms |

Each pair used the same inputs in a rollback-only transaction. The 500-person row is one sample, so it does not support a percentile estimate. Time Review scoped to one employee took 45–50 ms median and returned about 15 KB on the 11–100 employee fixtures. The initial Payroll data exchange remains one Run RPC, plus the existing separate foundation and bank reads. The browser makes zero full-evidence RPCs on Summary navigation or dialog closure. For an employee edit the refreshed Summary carries Run readiness, totals, row order and changed compact rows. It still evaluates live Run-wide freshness, which is the dominant server cost for 50 or more employees. No 50-, 100- or 500-employee end-to-end browser timings are claimed from the rollback-only database fixtures.

The Full read was compared before and after the migration for a blocked draft, a public holiday draft and a frozen run. Scoped Time Review matched the complete evidence for the selected worker. Additional rollback checks covered employer transfer and unpriced clocks, PCB retry and confirmed amounts, corrections and adjustments, authoritative totals, and rejection of unauthorized and cross-Run requests. Frozen results use the existing snapshot endpoint.

## Phase 3: Summary execution and initial navigation

The compact response still ran the full canonical calculation and input fingerprint before projecting the fields needed in Summary. At 50 employees, transaction-local profiling counted 4,500 calls to the daily evidence base for 1,500 employee-dates. Pricing, PH and Run time readiness each read the same inputs. Confirmed statutory projections could independently project current earnings again to check the saved calculation fingerprint. Run membership and authorization also repeated the same effective assignment resolution.

Within a single read snapshot, the Summary now batches latest payable-time versions per employee and shares each day's live source and review classification. Membership, calculation and workplace checks reuse the same dated employment resolution. Statutory freshness compares to the earnings projection already calculated for that employee, and confirmed PCB uses membership already verified by the Run read. The assigned calendar dates bound the existing PH fallback on missing-source days. Finalization still validates current inputs through the canonical authorities. The release adds no persisted projection and no index. The measured fixture had no shared-block reads from disk and performance was dominated by repeated function calls and cache hits.

| 50-employee instrumented Summary | Before | After |
| --- | ---: | ---: |
| EXPLAIN ANALYZE execution | 2,479.7 ms | 806.9 ms |
| Shared buffer hits | 188,068 | 59,127 |
| Shared disk reads / WAL bytes | 0 / 0 | 0 / 0 |
| Nested statement calls | 79,520 | 22,823 |
| Daily source evidence base calls | 4,500 | 1,500 |
| Effective assignment-at-date calls | 12,150 | 3,150 |
| Period employment resolution calls | 300 | 50 |

Function counts use transaction-local PostgreSQL statistics. Nested statement counts use same-role/database `pg_stat_statements` deltas and can include concurrent activity. PostgreSQL reports the outer function as a Result node. The statement and function counters identify where execution time goes inside it.

| Matched rollback-only fixture | Samples per phase | Before p50 / p95 | After p50 / p95 | Summary bytes |
| --- | ---: | ---: | ---: | ---: |
| 11 employees | 7 | 517 / 558 ms | 181 / 193 ms | 18,900 |
| 50 employees | 4 | 2,293 / 2,369 ms | 751 / 758 ms | 82,980 |
| 100 employees | 3 | 4,506 / 4,509 ms | 1,509 / 1,512 ms | 165,134 |
| 500 employees | 1 | 33,767 ms | 12,693 ms | 822,337 |

All four sizes used Hourly employees with effective compensation and two attendance records per person. Summary JSON fingerprints and response sizes matched exactly on the same fixture rows. The 500-employee observation is one matched pair. Full validation remains expensive for that size, and these fixtures do not reproduce the complete mix of shifts, contributions and calculation states in a large live Run.

In a matched 22-decision rollback-only Time Review replay, the save RPC took 6.94 / 8.56 ms p50 / p95 before and 6.85 / 7.52 ms after, excluding browser/network. The Summary immediately following each save took 294 / 308 ms before and 107 / 114 ms after. The replay preserved the original decisions, audit receipts, version history and existing finalized snapshots. It verified lost-response recovery, idempotent retry, canonical post-recalculation earnings and matching Summary/full readiness after the decisions. Separate checks found equal full and compact projections for a blocked draft and a PH draft, equal frozen results, and correct transferred attendance, adjustments, PCB, statutory totals and Finalize validation.

Initially, direct Run links waited for the foundation response before issuing the Run read. The existing authenticated shell starts before either RPC. Deep links now load each independently and match the Run status and ID before displaying the returned Summary or frozen record. Request count stays at two for these reads; the one-time entry request replaces the serialized Run read. Overview still uses the foundation response to identify the applicable Run.
