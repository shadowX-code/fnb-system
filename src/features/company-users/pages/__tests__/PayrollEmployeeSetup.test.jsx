import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
const mocks=vi.hoisted(()=>({ readStatutorySetup:vi.fn(),confirmStatutorySetup:vi.fn(),adjustRecurring:vi.fn(),readDeductionAuthorizations:vi.fn(),readLindungSetup:vi.fn(),previewLindungSetup:vi.fn() }));
vi.mock('../../../../services/payrollService.js',()=>({ payrollService:mocks }));
import StatutorySetup, { statutorySchemeLabel, statutorySetupHelp } from '../PayrollStatutorySetup.jsx';
import Components, { componentTimeline } from '../PayrollEmployeeComponents.jsx';
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.readDeductionAuthorizations.mockResolvedValue([]);
  mocks.previewLindungSetup.mockResolvedValue({valid:true,fields:[]});
  mocks.readLindungSetup.mockResolvedValue({employee:{},legal_entities:[],history:[],current:{status:"unresolved"},fingerprint:"lindung"});
  mocks.readStatutorySetup.mockResolvedValue({history:{applicability:[],categories:[]},applicability:{epf:false,socso:true,eis:true,pcb:false},schemes:{epf:{state:'not_applicable'},socso:{recommendation:'first_category_base'},eis:{recommendation:'standard'},pcb:{state:'not_applicable'}},next_effective_from:'2026-09-28',fingerprint:'trusted'});
});
afterEach(cleanup);
describe('Payroll employee setup',()=>{
  it('blocks stale confirmation until an explicit same-modal refresh',async()=>{
    mocks.confirmStatutorySetup.mockRejectedValueOnce(Object.assign(new Error('stale'),{cause:{code:'PT409',details:'payroll_statutory_setup_stale'}})).mockResolvedValueOnce({});
    const close=vi.fn();
    render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={close} />);
    await screen.findByText(/Act 4 · First Category/);
    await vi.waitFor(()=>expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button',{name:'Confirm Statutory Setup'}));
    await screen.findByText('Statutory information was updated');
    expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'Refresh Setup'}));
    await vi.waitFor(()=>expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button',{name:'Confirm Statutory Setup'}));
    await vi.waitFor(()=>expect(close).toHaveBeenCalled());
  });
  it('uses a payroll month rather than a second day-level date validation',async()=>{
    mocks.readStatutorySetup.mockResolvedValue({history:{applicability:[],categories:[]},applicability:{epf:false,socso:false,eis:false,pcb:false},schemes:{},next_effective_from:'2026-08-02',latest_effective_from:'2026-08-01',minimum_effective_from:'2026-08-02',fingerprint:'trusted'});
    render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={vi.fn()} />);
    await screen.findByRole('button',{name:'Effective Payroll Month'});
    await vi.waitFor(()=>expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false));
    expect(screen.queryByRole('textbox',{name:/Effective From/})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Confirm Statutory Setup'}));
    await vi.waitFor(()=>expect(mocks.confirmStatutorySetup).toHaveBeenCalledWith(expect.objectContaining({effectiveFrom:'2026-08-01'})));
  });
  it('confirms server recommendation without repetitive source/reason inputs',async()=>{
    const saved=vi.fn(),close=vi.fn();
    render(<StatutorySetup profile={{id:'p',employee_name:'QA'}} onSaved={saved} onClose={close} />);
    await screen.findByText(/Act 4 · First Category/);
    await vi.waitFor(()=>expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false));
    expect(screen.queryByRole('textbox',{name:/Evidence \/ source/})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Confirm Statutory Setup'}));
    await vi.waitFor(()=>expect(close).toHaveBeenCalled());
    expect(mocks.confirmStatutorySetup).toHaveBeenCalledWith(expect.objectContaining({profileId:'p',fingerprint:'trusted',categories:{socso:'first_category_base',eis:'standard'},lindungIntent:expect.objectContaining({status:'unresolved',effective_month:'2026-09-01'}),lindungFingerprint:'lindung',requestId:expect.any(String)}));
    expect(screen.queryByText('EPF category')).toBeNull();
    expect(saved).toHaveBeenCalled();
  });
  it('insufficient evidence explains the missing fact and expands only Complete Setup guidance',async()=>{
    mocks.readStatutorySetup.mockResolvedValue({history:{applicability:[],categories:[]},applicability:{epf:true,socso:false,eis:false,pcb:false},schemes:{epf:{issue:'epf_birthdate_unverified'}},next_effective_from:'2026-09-28',fingerprint:'trusted'});
    render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={vi.fn()} />);
    await screen.findByText(/Confirm a valid date of birth/);
    expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(true);
    expect(screen.queryByRole('textbox',{name:'Override reason'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Override'})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Complete Setup'}));
    expect(screen.getByText(/Correct missing or inaccurate identity information/)).not.toBeNull();
  });
  it('requires evidence only after changing a recommendation, and clears it when restored',async()=>{
    render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={vi.fn()} />);
    await screen.findByText(/Act 4 · First Category/);
    await vi.waitFor(()=>expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false));
    fireEvent.click(screen.getAllByRole('button',{name:'Override',exact:true})[0]);
    expect(screen.queryByRole('textbox',{name:/Supporting evidence/})).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'SOCSO category'}));
    fireEvent.click(screen.getByRole('button',{name:'Act 4 · Second Category'}));
    expect(screen.getByRole('textbox',{name:/Supporting evidence \/ source/})).not.toBeNull();
    expect(screen.getByRole('textbox',{name:/Override reason/})).not.toBeNull();
    expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'Use recommendation'}));
    expect(screen.queryByRole('textbox',{name:/Supporting evidence/})).toBeNull();
    expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false);
  });
  it('Off to On immediately resolves canonical evidence and does not add PCB category',async()=>{
    mocks.readStatutorySetup.mockImplementation((id,date,input)=>Promise.resolve({history:{applicability:[],categories:[]},applicability:input || {epf:false,socso:false,eis:false,pcb:false},schemes:{epf:input?.epf?{recommendation:'malaysian_under_60'}:{state:'not_applicable'},pcb:{state:'not_applicable'}},next_effective_from:'2026-09-28',fingerprint:'trusted'}));
    render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={vi.fn()} />);
    await screen.findByRole('button',{name:'EPF applicability'});
    fireEvent.click(screen.getByRole('button',{name:'EPF applicability'}));
    fireEvent.click(screen.getByRole('button',{name:'Applicable',exact:true}));
    await screen.findByText(/Malaysian · under 60/);
    expect(mocks.readStatutorySetup).toHaveBeenCalledWith('p','2026-09-01',expect.objectContaining({epf:true}));
    expect(screen.queryByRole('textbox',{name:'Override reason'})).toBeNull();
    expect(screen.queryByRole('button',{name:'PCB category'})).toBeNull();
  });
  it('distinguishes unsupported existing evidence from missing evidence',()=>{
    expect(statutorySetupHelp('socso_age_category_review_required',{birthday:'2017-02-01'})).toContain('2017-02-01');
    expect(statutorySetupHelp('eis_prior_contribution_history_unverified')).toContain('Prior contribution history');
    expect(statutorySetupHelp('epf_citizenship_category_unverified',{nationality:'Other'})).toContain('outside the currently supported');
  });
  it('Not Applicable is terminal and PCB has no category concept',()=>{
    expect(statutorySchemeLabel('socso',{state:'confirmation_required',recommendation:'first_category_base'})).toBe('Confirmation Required');
    expect(statutorySchemeLabel('socso',{state:'scheduled',applicable:true,category:'first_category_base',effective_from:'2026-09-27'})).toBe('Act 4 · First Category');
    expect(statutorySchemeLabel('epf',{state:'not_applicable'})).toBe('Not Applicable');
    expect(statutorySchemeLabel('pcb',{state:'not_applicable'})).toBe('Not Applicable');
    expect(statutorySchemeLabel('pcb',{state:'confirmed'})).toBe('Applicable · monthly confirmation');
    expect(statutorySchemeLabel('socso',{state:'setup_required'})).toBe('Setup Required');
  });
  it('keeps historical amount independent of scheduled change/stop',()=>{
    const versions=[{effective_from:'2026-01-01',amount:100,is_active:true},{effective_from:'2026-10-01',amount:200,is_active:true},{effective_from:'2026-11-01',amount:0,is_active:false}];
    expect(componentTimeline(versions,'2026-07-31').current.amount).toBe(100);
    expect(componentTimeline(versions,'2026-09-26').upcoming).toHaveLength(2);
    expect(componentTimeline(versions,'2026-11-01').current.is_active).toBe(false);
  });
  it('shows component history and exposes append-only Change Amount and Stop',async()=>{
    render(<Components date="2026-09-26" profile={{id:'p',employee_name:'QA',recurring:[{id:'v1',component_id:'c',effective_from:'2026-01-01',amount:100,is_active:true,reason:'Original'},{id:'v2',component_id:'c',effective_from:'2026-10-01',amount:200,is_active:true,reason:'Scheduled'}]}}
      components={[{id:'c',name:'Allowance',component_type:'allowance',is_active:true}]} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText('Scheduled change')).not.toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'View Allowance history'}));
    expect(screen.getByText('Future Changes')).not.toBeNull();
    expect(screen.getByText('Effective-dated History')).not.toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'Stop Component'}));
    expect(screen.getByRole('button',{name:'Stop Component'}).disabled).toBe(true);
    expect(screen.getByText(/scheduled changes cannot overlap/)).not.toBeNull();
  });
});

 it('one effective month governs all five components and one atomic future save',async()=>{
  mocks.readStatutorySetup.mockResolvedValue({history:{applicability:[],categories:[]},applicability:{epf:false,socso:false,eis:false,pcb:false},schemes:{},complete:true,next_effective_from:'2026-10-03',fingerprint:'trusted'});
  render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={vi.fn()}/>);
  await screen.findByRole('button',{name:'Effective Payroll Month'});
  expect(screen.getAllByRole('button',{name:'Effective Payroll Month'})).toHaveLength(1);
  expect(screen.getByRole('region',{name:'Statutory Coverage'}).textContent).toContain('EPF');
  expect(screen.queryByText(/Historical confirmation:/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Effective Payroll Month'}));
  fireEvent.click(screen.getByRole('gridcell',{name:'Nov',exact:true}));
  await vi.waitFor(()=>expect(mocks.readLindungSetup).toHaveBeenCalledWith('p','2026-11-01'));
  await vi.waitFor(()=>expect(screen.getByRole('button',{name:'Confirm Statutory Setup'}).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'Confirm Statutory Setup'}));
  await vi.waitFor(()=>expect(mocks.confirmStatutorySetup).toHaveBeenCalledWith(expect.objectContaining({effectiveFrom:'2026-11-01',applicability:{epf:false,socso:false,eis:false,pcb:false},lindungIntent:expect.objectContaining({effective_month:'2026-11-01'}),lindungFingerprint:'lindung'})));
 });
 it('historical guidance appears only after intentional selection with missing coverage',async()=>{
  mocks.readStatutorySetup.mockResolvedValue({history:{applicability:[],categories:[]},applicability:{epf:false,socso:false,eis:false,pcb:false},schemes:{},complete:false,next_effective_from:'2026-10-03',fingerprint:'trusted'});
  render(<StatutorySetup profile={{id:'p'}} onSaved={vi.fn()} onClose={vi.fn()}/>);
  await screen.findByRole('button',{name:'Effective Payroll Month'});
  expect(screen.queryByText(/Historical confirmation:/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Effective Payroll Month'}));fireEvent.click(screen.getByRole('gridcell',{name:'Sept',exact:true}));
  await screen.findByText(/Historical confirmation:/);
 });

it('records a first recurring wage advance with its source and without a permit', async () => {
  mocks.adjustRecurring.mockResolvedValue('version');
  const onSaved = vi.fn();
  render(<Components date="2026-09-01" entityId="entity" profile={{id:'p',employee_name:'QA',recurring:[]}}
    components={[{id:'advance',name:'Salary Advance',code:'salary_advance',component_type:'deduction',
      is_active:true,mid_period_policy:'next_full_period'}]} onClose={vi.fn()} onSaved={onSaved} />);
  fireEvent.click(screen.getByRole('button',{name:'Add Component'}));
  fireEvent.click(screen.getByRole('button',{name:/Pay Component/}));
  fireEvent.click(screen.getByRole('option',{name:'Salary Advance',exact:true}));
  fireEvent.change(screen.getByRole('spinbutton',{name:/Amount \(MYR\)/}),{target:{value:'50'}});
  fireEvent.change(screen.getByRole('textbox',{name:/^Reason/}),{target:{value:'Approved advance repayment'}});
  await screen.findByText(/No eligible evidence on file/);
  const save = screen.getByRole('button',{name:'Save Change'});
  expect(save.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Record supporting evidence'}));
  expect(screen.queryByRole('textbox',{name:/Labour Department permission/})).toBeNull();
  fireEvent.change(screen.getByRole('textbox',{name:/Wage advance record reference/}),{target:{value:'QA wage advance'}});
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button',{name:'Use this evidence'}));
  fireEvent.click(save);
  await vi.waitFor(()=>expect(mocks.adjustRecurring).toHaveBeenCalledWith(expect.objectContaining({
    effectiveFrom:'2026-09-01', amount:50, reason:expect.stringContaining('"legal_basis":"interest_free_advance"'),
  })));
  expect(onSaved).toHaveBeenCalled();
});

it('reuses the valid saved recurring authorization on Change Amount', async () => {
  mocks.readDeductionAuthorizations.mockResolvedValue([{id:'prior',reference:'QA-loan',limit:100}]);
  mocks.adjustRecurring.mockResolvedValue('successor');
  render(<Components date="2026-09-01" entityId="entity" profile={{id:'p',employee_name:'QA',recurring:[
    {id:'prior',component_id:'loan',effective_from:'2026-08-01',is_active:true,amount:50}
  ]}} components={[{id:'loan',name:'Staff Loan Repayment',code:'staff_loan_repayment',component_type:'deduction',
    is_active:true,mid_period_policy:'next_full_period'}]} onClose={vi.fn()} onSaved={vi.fn()} />);
  fireEvent.click(screen.getByRole('button',{name:'View Staff Loan Repayment history'}));
  fireEvent.click(screen.getByRole('button',{name:'Change Amount'}));
  await screen.findByText('QA-loan');
  expect(screen.queryByText('Deduction authorization')).toBeNull();
  fireEvent.change(screen.getByRole('textbox',{name:/^Reason/}),{target:{value:'Updated instalment'}});
  fireEvent.change(screen.getByRole('spinbutton',{name:/Amount/}),{target:{value:'75'}});
  fireEvent.click(screen.getByRole('button',{name:'Save Change'}));
  await vi.waitFor(()=>expect(mocks.adjustRecurring).toHaveBeenCalledWith(expect.objectContaining({
    authorizationId:'prior',amount:75,reason:'Updated instalment',
  })));
});
