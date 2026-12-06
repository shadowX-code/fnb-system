import { compactMonth, money, periodLabel } from '../reports/components/reportingFormatters.js';

export const reportPrefix = 'Business report · ';
export const followPrefix = 'Continue investigation · ';
export const isReport = turn => !turn.voice && turn.prompt?.startsWith(reportPrefix);
export const isAvailable = turn => turn?.state === 'completed' && !turn.scope_withheld && Boolean(turn.reply);
export const reportTime = turn => new Date(turn.finished_at || turn.created_at).toLocaleString([], {dateStyle:'medium',timeStyle:'short'});
export const formatAmount = amount => Number.isFinite(amount) ? money({presence:'present',amount}) : 'Unavailable';
const financialNames = {
  revenue:'Operational revenue', purchase_based_cogs:'Purchase-based cost',
  opex:'Operating expenses', net_profit:'Management EBITDA',
};
const readable = text => typeof text === 'string' ? text.replace(/^read_/,'').replaceAll('_',' ').replace(/^./, c=>c.toUpperCase()) : '';
const periodText = period => period?.year && period.month ? periodLabel(period)
  : [period?.from,period?.to].filter(Boolean).join(' – ') || period?.year;

// Only chart owner-projected amounts. Never parse model prose or infer monthly values from a page of records.
function sourceView(item, index) {
  const args = item.requested_scope || {}, scope = item.resolved_scope || {};
  const source = readable(item.capability) || 'Business source';
  const series = [];
  const values = [];
  const add = (name, value) => values.push({name, value});
  const purchases = Array.isArray(item.monthly_totals) && item.currency === 'MYR';
  const year = item.year || String(args.month || '').slice(0,4);
  const annual = args.mode === 'supplier_year' || item.months?.length === 12;
  const period = annual ? year : periodText(item.report?.period) || periodText(scope.period)
    || [args.from,args.to].filter(Boolean).join(' – ') || args.month || args.year;
  const filters = [scope.outlet?.name || item.outlet?.name || item.report?.outlet?.name || args.outlet_name,
    scope.brand?.name, period, args.supplier_name, args.reference, args.sku, args.item_name,
    args.movement_type, args.status, args.page > 1 && 'Page '+args.page].filter(Boolean).join(' · ');
  const addSeries = (name, records, amount) => {
    const data = records.map(row => Number.isFinite(amount(row)) ? amount(row) : null);
    series.push({name, labels:records.map(row=>compactMonth(row.month)), data});
  };
  if (purchases) {
    add('Recorded purchases', formatAmount(item.recorded_total));
    addSeries('Purchases',item.monthly_totals,row=>row.entry_count > 0 ? row.amount : null);
    for (const row of item.rows || []) add('Supplier · '+(row.supplier_name || 'Unlabelled'),formatAmount(row.amount));
    for (const row of item.category_breakdown || []) add('Category · '+(row.category_name || 'Unlabelled'),formatAmount(row.amount));
  } else if (item.capability === 'read_purchase_comparison' && Array.isArray(item.months)) {
    addSeries('Purchases',item.months,row=>row.purchase_record_count > 0 ? row.recorded_purchase_amount : null);
  } else if (item.capability === 'read_sales_comparison' && Array.isArray(item.months)) {
    for (const key of ['current','previous_year']) {
      addSeries('Net sales · '+(key === 'current' ? year : Number(year)-1),item.months,
        row=>row[key]?.source_record_count > 0 ? row[key].values?.netSales : null);
    }
  }
  for (const report of [item.report,item.comparison_report].filter(Boolean)) {
    for (const [name,label] of Object.entries(financialNames)) {
      const metric = report.financials?.[name];
      if (metric) add(label+' · '+periodLabel(report.period), metric.presence === 'present' ? formatAmount(metric.amount) : readable(metric.presence) || 'Unavailable');
    }
  }
  for (const metric of item.metric_evidence || []) {
    const name = metric.metric === 'inventory_adjusted_cogs' ? 'Inventory-adjusted Actual COGS' : readable(metric.metric);
    const measured = metric.unit === 'percent' ? (Number.isFinite(metric.value) ? metric.value.toFixed(2)+'%' : 'Unavailable') : formatAmount(metric.value);
    add(name+' · '+periodLabel(metric.period),metric.status === 'available' ? measured : readable(metric.status));
  }
  if (item.outlet_coverage && Array.isArray(item.by_outlet)) {
    add('Comparable outlets',item.outlet_coverage.complete+' of '+item.outlet_coverage.population);
    for (const row of item.by_outlet) add(row.outlet.name+' · Management EBITDA',
      row.status==='complete' ? formatAmount(row.financials?.net_profit?.amount) : readable(row.status));
  }
  if (item.capability === 'read_operating_expenses' && item.recorded_months > 0) {
    add('Recorded operating expenses',formatAmount(item.total_amount));
  }
  if (Number.isSafeInteger(item.total_matching)) add(purchases?'Supplier groups':'Matching records',String(item.total_matching));
  const notes = [item.capability === 'read_operating_expenses' && 'Monthly totals only. No transaction or category detail.',
    item.truncated && 'Only part of the matching records is shown.',
    item.period_complete === false && (item.outlet_coverage ? 'Only complete outlets support comparison.' : 'The reporting period is incomplete.'),
    item.category_breakdown?.length && 'Supplier and category views describe the same purchases. Do not add the two.',
    item.category_breakdown?.some(row=>row.supplier_fallback_count>0) && 'Some category names come from the supplier record.',
    item.category_truncated && 'Only the leading categories are shown.',
    item.completeness?.aggregate_scope==='not_asserted' && 'This view cannot establish a complete total.',
    item.total_matching === 0 && 'No matches for these filters. This does not rule out activity elsewhere.',
    ...series.filter(s=>s.data.includes(null)).map(s=>s.name+' · '+s.data.filter(Number.isFinite).length+' of '+s.data.length+' months recorded.'),
    ...[item.limitations,item.analysis_limitation].flat().filter(value=>typeof value==='string')].filter(Boolean);
  return {source:'['+(index+1)+'] '+source,filters,values,series,notes,asOf:item.as_of};
}

export function projectReport(turn) {
  if (!isAvailable(turn)) return null;
  const evidence = turn.evidence;
  const items = evidence?.items || (evidence?.capability ? [evidence] : []);
  const sources = items.map(sourceView);
  const incomplete = !sources.length || ['unavailable','partial'].includes(evidence?.investigation?.status)
    || items.some(item=>item.truncated || item.category_truncated || item.period_complete === false || item.metric_evidence?.some(m=>m.status!=='available')
      || Object.values(item.report?.financials || {}).some(m=>m.presence!=='present'))
    || sources.some(source=>source.series.some(s=>s.data.includes(null)));
  const coverage = !sources.length ? 'No verified business sources' : incomplete ? 'Partial evidence' : 'Source evidence attached';
  const objective = turn.prompt.slice(isReport(turn) ? reportPrefix.length : turn.prompt.startsWith(followPrefix) ? followPrefix.length : 0);
  return {objective,coverage,sources,reply:turn.reply};
}

export function reportRows(report, freshness) {
  const rows = [];
  function add(section,detail) {
    // Bound table row height even for long multilingual paragraphs in portrait exports.
    for (const part of String(detail).match(/.{1,180}/gu) || []) rows.push({id:rows.length,section,detail:part});
  }
  add('Question',report.objective);
  add('Coverage',report.coverage+' · '+freshness);
  add('Analysis',report.reply);
  for (const source of report.sources) {
    add('Source', [source.source,source.filters,source.asOf].filter(Boolean).join(' · '));
    for (const {name,value} of source.values) add(name,value);
    for (const {name,labels,data} of source.series) add(name,labels.map((label,i)=>label+' '+formatAmount(data[i])).join(' · '));
    for (const note of source.notes) add('Limitations',note);
  }
  return rows;
}
