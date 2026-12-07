-- Retire only the unreleased Payroll entry point. Canonical Leave records,
-- approval commands, and Payroll proration authorities are preserved.
drop function if exists public.payroll_record_unpaid_leave(uuid,uuid,uuid,date,text);
notify pgrst,'reload schema';
