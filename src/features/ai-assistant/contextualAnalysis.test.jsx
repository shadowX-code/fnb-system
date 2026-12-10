import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PurchaseComparisonPage from '../sales-purchase/pages/PurchaseComparisonPage.jsx';
import SalesComparisonPage from '../sales-purchase/pages/SalesComparisonPage.jsx';
import { assistantCall } from './nativeAssistantService.js';

vi.mock('./assistantEnvironment.js',()=>({ASSISTANT_STAGING_ALLOWED:true}));
vi.mock('./nativeAssistantService.js',()=>({assistantCall:vi.fn()}));
vi.mock('../../services/purchaseComparisonService.js',()=>({
  readPurchaseComparison:async()=>({
    year:2025, years:[2025], outletId:'outlet-id',
    months:[2024,2025].flatMap(year=>Array.from({length:12},(_,i)=>({
      year, month:i+1, netSales:year===2025&&i===4?100:null, totalPurchase:null, purchases:[],
    }))),
  }),
}));
vi.mock('../../services/salesRecordService.js',()=>({salesRecordService:{getSalesRecordsForYear:async()=>[]}}));
vi.mock('../../services/auditLogService.js',()=>({auditLogService:{}}));
const store={outlets:[{id:'outlet-id',name:'River Café',status:'active'}],salesRecords:[],purchaseRecords:[],
  salesChannels:[],outletTaxConfigs:[],purchaseCategories:[],suppliers:[],operatingExpenses:[],specialMonths:[]};
const auth={session:{},user:{id:'actor'},hasPermission:()=>true,isProtectedRole:true};
afterEach(()=>{cleanup();localStorage.clear();vi.clearAllMocks();});

it.each([[PurchaseComparisonPage,'Purchase'],[SalesComparisonPage,'Sales']])('prepares an editable contextual question without sending records or making a paid call (%s)',async(Page,name)=>{
  localStorage.setItem('salesPurchase.periodFilters',JSON.stringify({outletId:'outlet-id',year:2025}));
  assistantCall.mockResolvedValue({runtime:{ready:true,capabilities:[{kind:'READ',availability:'connected',module_id:name.toLowerCase()+'-comparison'}]}});
  render(<Page store={store} setStore={vi.fn()} ui={{notify:vi.fn()}} auth={auth}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Analyze with AI'},{timeout:4000}));
  expect((await screen.findAllByText('River Café')).length).toBeGreaterThan(0);
  fireEvent.click(await screen.findByRole('button',{name:'Generate Report'}));
  const field=await screen.findByRole('textbox',{name:'What should the report cover?'});
  expect(field.value).toContain('Review');
  expect(field.value).not.toContain('outlet-id');
  expect(assistantCall.mock.calls.every(([action])=>action==='status')).toBe(true);
});
