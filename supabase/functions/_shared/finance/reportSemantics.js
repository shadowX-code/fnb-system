import {diagnosticRatio} from './metricComparisons.js';
import {monthlyFinancialDataset} from './monthlyReporting.js';
import {operationalEvidence} from './operationalComparison.js';

const report='read_operational_financials';
const purchases={role:'Recorded purchasing cost',operation:'read_purchase_records',mode:'list',join:'Same authorized outlet and recorded calendar month; supplier/category detail explains spend composition only.'};
const sales={role:'Signed Sales Input amounts by channel',operation:'read_sales_records',mode:'list',join:'Same authorized outlet, calendar month and sales-channel identity; operational Revenue comes from Reporting net of recorded channel adjustments.'};
const reportedSales={role:'Operational Revenue and sales coverage',operation:report,join:'Use the Revenue of the same outlet population, MYR and calendar month.'};
const reportedPurchases={role:'Purchase-based operating costs and coverage',operation:report,join:'Use complete recorded purchases for the same outlet population, MYR and calendar month.'};
const stock={role:'Published opening and closing stock valuation',operation:report,mode:'closing_stock',join:'Same outlet and valuation basis. Each month needs its immediately preceding month-end publication for opening and its own month-end publication for closing.'};
const publication={role:'Closing publication and revision status',operation:'read_inventory_checks',mode:'closing',join:'Match outlet and accounting month. The physical count date and approval date can differ.'};
const expenses={role:'Recorded operating expenses',operation:'read_operating_expenses',join:'Same outlet, calendar month and currency. Confirm recorded coverage, including a genuine recorded zero.'};

const monthly={
 grain:'Outlet × calendar month, or an explicitly authorized Reporting population for a single-month aggregate.',
 dimensions:['outlet','calendar_month','currency'],
 time_basis:'Calendar month in the Malaysia business calendar.',
};
const comparison='Align calendar periods, the requested outlet populations, MYR and the identical operational metric basis. Use complete inputs for each scope. Compare margins only with positive Revenue.';
export const financeAnalyses={
 purchase_ratio:{...monthly,title:'Purchase Ratio',terms:['purchases to sales','purchase to sales ratio','purchases over sales','share of revenue spent on purchases','purchase ratio','purchases as a share of sales','purchases as a percentage of sales','purchases as a percent of sales','share of sales spent on purchases','percentage of sales went to purchases','what share of revenue went to purchases','purchases divided by sales','purchases relative to sales','nisbah belian','采购比率','採購比率'],
  mode:'purchase_ratio',formula:'Recorded purchases ÷ operational net Revenue × 100.',basis:'operational_purchase_ratio',
  dependencies:[reportedPurchases,reportedSales,purchases,sales],limitations:'Positive Revenue and complete compatible inputs required. A recorded zero numerator yields zero. Unentered activity stays missing. No stock adjustment.'},
 inventory_adjusted_cogs:{...monthly,title:'Inventory-adjusted Actual COGS',terms:['inventory adjusted cost','stock consumption cost','cost of sales after stock','cogs','actual cogs','actual cost of goods sold','inventory-adjusted cogs','stock adjusted cogs','stock adjusted cost of sales','what stock was actually consumed','cost of goods sold','kos jualan sebenar','实际销货成本','實際銷貨成本','库存调整后的成本'],
  mode:'inventory_adjusted_cogs',formula:'Opening inventory + eligible purchases ± applicable cost adjustments − closing inventory. The ratio divides supported cost by complete positive applicable Revenue.',
  grain:'One outlet × calendar month for verification of stock completeness.',
  basis:'inventory_adjusted_actual',dependencies:[reportedPurchases,reportedSales,stock,publication,purchases,sales],
  limitations:'FeedX Reporting has no canonical Actual COGS measure reconciling valuation basis, eligible purchases and adjustments. Even complete publications alone cannot establish Actual COGS. Sales is needed to express a cost ratio.'},
 profitability:{...monthly,title:'Operational management EBITDA',terms:['which outlets','which branches','outlet attention','outlet review','outlets need','financial performance','business performance','company performance','management report','financial review','outlet performance','financial results','profitable','earnings','losing money','profit decline','profit gap','profit comparison','untung','prestasi perniagaan','盈利能力','经营表现','outlet profitability','profitability','management ebitda','management earnings','operating profit','management profit','profit margins','compare outlets','which outlet made more','which branch earned more','how profitable','keuntungan cawangan','门店盈利','門店盈利'],
  formula:'Operational net Revenue − purchase-based operating costs − recorded operating expenses.',basis:'operational_management_ebitda',
  dependencies:[{role:'Outlet performance and incomplete coverage',operation:report,mode:'outlet_review',join:'Use null outlet for an explicitly requested population and one calendar month. Compare complete outlets only.'},reportedSales,reportedPurchases,expenses,purchases,sales],comparison,
  limitations:'Arithmetic contributions explain a difference in the reporting measure. Causal explanations require separate operational evidence. Labour is not independently classified. Not accounting profit or cash flow.'},
 ebitda_margin:{...monthly,title:'Management EBITDA margin',terms:['ebitda margin','outlet margin','margin gap'],
  formula:'Operational management EBITDA ÷ operational net Revenue × 100.',basis:'operational_management_ebitda',
  dependencies:[reportedSales,reportedPurchases,expenses],comparison,
  limitations:'Use complete EBITDA and positive Revenue; the current Finance analysis comparison returns this diagnostic. Do not mix with accounting margin.'},
 revenue_growth:{...monthly,title:'Operational Revenue growth',terms:['revenue growth','sales growth','revenue change'],
  formula:'(Current operational Revenue − earlier operational Revenue) ÷ earlier operational Revenue × 100.',
  basis:'operational_revenue',dependencies:[reportedSales,sales],comparison,
  limitations:'The earlier period must precede the current one and have positive Revenue. Missing, partial or differently based periods do not support growth.'},
 closing_stock:{...monthly,title:'Published Closing Stock valuation',terms:['closing stock','closing stock valuation','opening stock','month end stock','nilai stok penutup','期末库存','期末庫存'],
  formula:'Sum of valued items in the published month-end revision; a partial revision only values covered items.',
  basis:'published_inventory_valuation',dependencies:[stock,publication],comparison,
  limitations:'Unpublished and incomplete revisions are distinct from a published complete zero. The posting period and physical count date can differ.'},
};

const coverage=input=>input?.presence==='present'?'available':input?.presence==='partial'?'incomplete':'missing';
const input=(role,source,report,value,status)=>({role,source,period:report.period,status,value});
export function purchaseRatioEvidence(report){
 const {financials}=monthlyFinancialDataset(report);
 const {cogs,revenue}=operationalEvidence(financials,[{semantic:'OPERATIONAL'}]);
 const ratio=diagnosticRatio(cogs,revenue);
 const inputs=[
  input('recorded_purchases','/restaurant/purchases/input',report,cogs.value,coverage(report.financials?.purchase_based_cogs)),
  input('operational_revenue','/finance/overview',report,revenue.value,coverage(report.financials?.revenue)),
 ];
 const status=ratio.value!==null?'available':inputs.some(row=>row.status==='incomplete')?'incomplete':
  inputs.some(row=>row.status==='missing')?'missing':'incompatible';
 return {metric:'purchase_ratio',basis:financeAnalyses.purchase_ratio.basis,unit:'percent',period:report.period,status,value:ratio.value,inputs};
}

export function actualCogsEvidence(report,opening,closing){
 const {inputs}=purchaseRatioEvidence(report);
 const stocks=[['opening_stock',opening],['closing_stock',closing]].map(([role,stock])=>
  ({role,source:'/finance/overview',authority:'Inventory published closing revision via Reporting',period:stock.period,status:stock.status,
   value:stock.amount,valued_items:stock.valued_items??null,total_items:stock.total_items??null,...(stock.error?{error:stock.error}:{})}));
 const availability=[...stocks.map(item=>item.status),inputs[0].status];
 const status=['query_failed','unpublished','incomplete','missing','incompatible'].find(state=>availability.includes(state))||'unavailable';
 return {metric:'inventory_adjusted_cogs',basis:financeAnalyses.inventory_adjusted_cogs.basis,unit:'MYR',period:report.period,status,value:null,
  inputs:[...stocks,...inputs],limitation:financeAnalyses.inventory_adjusted_cogs.limitations};
}
