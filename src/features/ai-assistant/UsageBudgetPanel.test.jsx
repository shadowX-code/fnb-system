import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import UsageBudgetPanel from './UsageBudgetPanel.jsx';
import {assistantCall} from './nativeAssistantService.js';

vi.mock('./nativeAssistantService.js',()=>({assistantCall:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});

const usage={text_turns:1,text_tokens:1750,missing_text_cost:0,text_recorded_nano:1500000,voice_recorded_nano:3200000,voice_seconds:74,allowance_nano:750000000};

it('shows independent usage and warning thresholds with explicit organization enforcement',async()=>{
 const org='56fad2ba-f371-4d00-a933-04e8ae7dce6c';
 assistantCall.mockImplementation(async action=>action==='usage_governance'?{
  can_edit:true,revision:4,monthly_reset_at:'2027-01-01T00:00:00+08:00',scopes:[
   {id:'environment',label:'Staging environment',limits:{monthly_budget_cents:100},usage},
   {id:org,label:'Example Organization',limits:{monthly_budget_cents:100},usage:{...usage,allowance_nano:920000000}},
  ],
 }:{saved:true});
 render(<UsageBudgetPanel/>);
 expect(await screen.findByText('70% budget alert')).toBeTruthy();
 expect(screen.getByText('Text estimate')).toBeTruthy();
 expect(screen.getByText('Voice estimate')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Budget scope'}));
 fireEvent.click(screen.getByRole('option',{name:'Example Organization'}));
 expect(await screen.findByText('90% budget alert')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Edit usage budget'}));
 const enforce=screen.getByRole('checkbox');
 expect(enforce.checked).toBe(false);
 fireEvent.click(enforce);
 fireEvent.click(screen.getByRole('button',{name:'Save usage budget'}));
 await waitFor(()=>expect(assistantCall).toHaveBeenCalledWith('usage_policy_save',{
  scope:org,revision:4,limits:{monthly_budget_cents:100,enforce_monthly:true},
 }));
});

it('leaves daily user limits blank and hides budget configuration without authority',async()=>{
 assistantCall.mockResolvedValueOnce({can_edit:true,revision:4,scopes:[{id:'environment',label:'Staging',limits:{},usage}]});
 const view=render(<UsageBudgetPanel/>);
 fireEvent.click(await screen.findByRole('button',{name:'Edit usage budget'}));
 expect(screen.getByLabelText('Text requests per user per day').value).toBe('');
 expect(screen.getByLabelText('Voice minutes per user per day').value).toBe('');
 expect(screen.getByRole('checkbox').disabled).toBe(true);
 view.unmount();
 assistantCall.mockResolvedValueOnce({can_edit:false,scopes:[]});
 render(<UsageBudgetPanel/>);
 await waitFor(()=>expect(screen.queryByText('Loading AI usage budgets…')).toBeNull());
 expect(screen.queryByRole('button',{name:'Edit usage budget'})).toBeNull();
});
