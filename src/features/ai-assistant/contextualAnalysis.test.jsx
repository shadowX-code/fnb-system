import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PurchaseComparisonPage from '../sales-purchase/pages/PurchaseComparisonPage.jsx';
import SalesComparisonPage from '../sales-purchase/pages/SalesComparisonPage.jsx';
import { assistantCall } from './nativeAssistantService.js';

vi.mock('./assistantEnvironment.js',()=>({ASSISTANT_STAGING_ALLOWED:true}));
vi.mock('./nativeAssistantService.js',()=>({assistantCall:vi.fn()}));
vi.mock('../../services/purchaseRecordService.js',()=>({purchaseRecordService:{getPurchaseRecordsForYear:async()=>[]}}));
vi.mock('../../services/salesRecordService.js',()=>({salesRecordService:{getSalesRecordsForYear:async()=>[]}}));
vi.mock('../../services/auditLogService.js',()=>({auditLogService:{}}));
const store={outlets:[{id:'outlet-id',name:'River Café',status:'active'}],salesRecords:[],purchaseRecords:[],
  salesChannels:[],outletTaxConfigs:[],purchaseCategories:[],suppliers:[],operatingExpenses:[],specialMonths:[]};
const auth={session:{},user:{id:'actor'},hasPermission:()=>true,isProtectedRole:true};
afterEach(()=>{cleanup();localStorage.clear();vi.clearAllMocks();});

it.each([[PurchaseComparisonPage,'Purchase'],[SalesComparisonPage,'Sales']])('prepares an editable contextual question without sending records or making a paid call (%s)',async(Page,name)=>{
  localStorage.setItem('salesPurchase.periodFilters',JSON.stringify({outletId:'outlet-id',year:2025}));
  render(<Page store={store} setStore={vi.fn()} ui={{notify:vi.fn()}} auth={auth}/>);
  fireEvent.click(screen.getByRole('button',{name:'Analyze with AI'}));
  const field=await screen.findByRole('textbox',{name:'What should the report cover?'});
  expect(field.value).toContain(name+' Comparison for River Café, calendar year 2025');
  expect(field.value).not.toContain('outlet-id');
  expect(assistantCall).not.toHaveBeenCalled();
});
