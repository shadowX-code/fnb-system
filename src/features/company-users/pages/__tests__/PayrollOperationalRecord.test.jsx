import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
const mocks = vi.hoisted(() => ({ readFinalizedRecord: vi.fn(), readBankInfo: vi.fn().mockResolvedValue([]) }));
vi.mock("../../../../services/payrollService.js", () => ({ payrollService: mocks }));
import { ResultDetail } from "../PayrollRunCalculationPanel.jsx";
vi.mock("../../../../services/employeeService.js",()=>({employeeService:{readBankInfo:mocks.readBankInfo}}));
import PayrollFinalizedRecord from "../PayrollFinalizedRecord.jsx";
afterEach(cleanup);
it("shows frozen employee identity, earnings and contributions without editable actions", async () => {
  mocks.readFinalizedRecord.mockResolvedValue({run:{revision:1,finalized_at:"2026-07-31T12:00:00Z"},period:{period_start:"2026-07-01"},finalized_by_name:"Approver",results:[{
    employee_id:"employee",employee_name:"Frozen Employee",time:[{id:"pinned-time",work_date:"2026-07-01",status:"approved_manual",approved_minutes:480,evidence:{leave_type:"unpaid",leave_id:"frozen-leave"}}],calculation:{revision:1,inputs:{compensation_start:{pay_basis:"monthly",effective_from:"2026-07-01"}},lines:[{kind:"earning",label:"Basic Salary",amount:2000}],gross_earnings:2000,non_statutory_deductions:50,reimbursements:0},
    statutory:{lines:[{scheme:"epf",applicable:true,category:"malaysian_under_60",source_row:"Part A line 134",schedule_version_id:"schedule",employee_amount:220,employer_amount:260},{scheme:"socso",employee_amount:9.75,employer_amount:34.15},{scheme:"eis",employee_amount:3.9,employer_amount:3.9},{scheme:"pcb",applicable:false,employee_amount:0}],net_pay:1716.35,employer_statutory_cost:298.05,total_employer_cost:2298.05},
  }]});
  render(<PayrollFinalizedRecord run={{id:"final"}} />);
  await screen.findByText("Frozen Employee");
  expect(mocks.readFinalizedRecord).toHaveBeenCalledWith("final");
  expect(screen.getByRole("columnheader",{name:"Deductions"})).toBeTruthy();
  fireEvent.click(screen.getByRole("button",{name:"View finalized Payroll for Frozen Employee",exact:true}));
  expect(screen.getByText("2026-07 · Finalized read-only Payroll statement")).toBeTruthy();
  expect(screen.getByRole("heading",{name:"Employee Deductions"})).toBeTruthy();
  expect(screen.getByRole("heading",{name:"Employer Contributions"})).toBeTruthy();
  expect(screen.getAllByText(/1,716.35/).length).toBeGreaterThan(1);
  expect(screen.queryByRole("button",{name:/Edit|Remove|Add Adjustment/})).toBeNull();
  fireEvent.click(screen.getByText("Calculation details",{exact:true}));
  expect(screen.getByText(/EPF · Part A line 134/)).toBeTruthy();
  expect(screen.queryByText(/EPF · Not Applicable/)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'View Time'}));
  expect(screen.getByText('Approved Unpaid Leave')).toBeTruthy();
  expect(screen.getByText(/Finalized evidence/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Correct Decision'})).toBeNull();
  expect(screen.queryByRole('link',{name:'View in Leave'})).toBeNull();
});
it("uses the shared Run record and bank results without separate requests", () => {
  mocks.readFinalizedRecord.mockClear();
  mocks.readBankInfo.mockClear();
  const refresh = vi.fn();
  const run = {id:"final",status:"finalized"};
  const bankRead = {forEmployee:vi.fn().mockReturnValue(null),refresh:vi.fn()};
  const view = render(<PayrollFinalizedRecord run={run} commandHeader bankRead={bankRead}
    runRead={{error:new Error("Snapshot unavailable"),refresh}} />);
  fireEvent.click(screen.getByRole("button",{name:"Retry"}));
  expect(refresh).toHaveBeenCalledOnce();
  view.rerender(<PayrollFinalizedRecord run={run} commandHeader bankRead={bankRead}
    runRead={{data:{results:[{employee_id:"employee",employee_name:"Frozen Employee"}]},refresh}} />);
  expect(screen.getByText("Frozen Employee")).toBeTruthy();
  expect(bankRead.forEmployee).toHaveBeenCalledWith("employee");
  expect(mocks.readFinalizedRecord).not.toHaveBeenCalled();
  expect(mocks.readBankInfo).not.toHaveBeenCalled();
});
it("keeps the canonical append-only cores and snapshot-only financial reads", () => {
  const sql=readFileSync("supabase/migrations/20260926123834_payroll_operational_record.sql","utf8");
  expect(sql).toContain("public.payroll_run_component_reverse(v_reverse_id,v_source.id,v_reason)");
  expect(sql).toContain("public.payroll_run_component_add(p_request_id,p_run_id,p_employee_id,p_component_id,p_amount,v_reason)");
  expect(sql).toContain("for update");
  expect(sql).toContain("'40001'");
  expect(sql).not.toMatch(/delete from|update public\.payroll_run_.*snapshots/i);
  const record=sql.slice(sql.indexOf("public.payroll_finalized_record_read"));
  expect(record).toContain("p.employee_name_snapshot");
  expect(record).toContain("c.calculation,'statutory',s.result");
  expect(record).not.toContain("payroll_run_statutory_versions");
  expect(record).not.toContain("payroll_compensation_versions");
  expect(record).toContain("'payroll.view'");
  expect(record).toContain("from public,anon");
});

it("preserves LINDUNG non-applicability versus opt-out in read-only statements", () => {
 const result={employee_name:"QA Employee",inputs:{},lines:[],issues:[]};
 const view=render(<ResultDetail result={result} statutory={{lines:[{scheme:"lindung",applicable:false,participation_status:"valid_opt_out",employee_amount:0}],issues:[]}} onClose={()=>{}} />);
 expect(screen.getByText("Valid Opt-Out")).toBeTruthy();
 expect(screen.queryByText("Not Applicable")).toBeNull();
 view.rerender(<ResultDetail result={result} statutory={{lines:[{scheme:"lindung",applicable:false,participation_status:"not_applicable",employee_amount:0}],issues:[]}} onClose={()=>{}} />);
 expect(screen.getByText("Not Applicable")).toBeTruthy();
 expect(screen.queryByText("Valid Opt-Out")).toBeNull();
});

it('preserves resolved salary and PH earnings while adjustment and Gross remain unresolved',()=>{
 render(<ResultDetail result={{employee_name:'QA Partial',gross_earnings:null,issues:['monthly_proration_jurisdiction_requires_review'],inputs:{},lines:[],earning_groups:[{code:'monthly_basic',label:'Basic Salary',amount:1800,presentation_model:'monthly_salary_partial_evidence_v1'},{code:'unpaid_absence',label:'Unpaid Absence',amount:null,presentation_model:'monthly_salary_partial_evidence_v1'},{code:'company_ph_benefit',label:'Public Holiday Allowance',amount:69.23}]}} statutory={{lines:[],issues:[],net_pay:null}} onClose={()=>{}}/>);
 expect(screen.getByText('Basic Salary')).toBeTruthy();
 expect(screen.getByText(/1,800.00/)).toBeTruthy();
 expect(screen.getByText(/69.23/)).toBeTruthy();
 expect(screen.getByText('Amount pending')).toBeTruthy();
 expect(screen.getByText('Confirmed unpaid absence · Deduction pending')).toBeTruthy();
 expect(screen.getByText(/Workplace information for this payroll period is required/)).toBeTruthy();
 expect(screen.queryByText(/1,869.23/)).toBeNull();
});
