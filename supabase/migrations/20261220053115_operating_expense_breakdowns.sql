-- Explanatory only. No changes to the financial source or Reporting.
create table public.operating_expense_breakdowns (
  outlet_id uuid not null,
  year integer not null,
  month integer not null,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  revision bigint not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid(),
  primary key (outlet_id, year, month),
  foreign key (outlet_id, year, month)
    references public.operating_expenses(outlet_id, year, month) on delete cascade
);

create function public.validate_operating_expense_breakdown()
returns trigger language plpgsql set search_path = '' as $$
declare item jsonb;
begin
  for item in select value from jsonb_array_elements(new.items) loop
    if jsonb_typeof(item) <> 'object'
      or not (item ?& array['category','amount'])
      or item - array['category','amount','note'] <> '{}'::jsonb
      or jsonb_typeof(item->'category') <> 'string'
      or item->>'category' not in ('Labour','Rent','Marketing','Utilities','Repairs & Maintenance','One-off Expenses')
      or jsonb_typeof(item->'amount') <> 'number'
      or (item->>'amount') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
      or (item ? 'note' and jsonb_typeof(item->'note') <> 'string')
    then
      raise exception 'Invalid operating expense breakdown item' using errcode = '23514';
    end if;
  end loop;
  new.revision := case when tg_op = 'INSERT' then 1 else old.revision + 1 end;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.validate_operating_expense_breakdown() from public, anon, authenticated;
create trigger validate_breakdown before insert or update on public.operating_expense_breakdowns
for each row execute function public.validate_operating_expense_breakdown();

alter table public.operating_expense_breakdowns enable row level security;
revoke all on public.operating_expense_breakdowns from public, anon, authenticated;
grant select, insert(outlet_id,year,month,items), update(items)
  on public.operating_expense_breakdowns to authenticated;

create policy breakdown_view on public.operating_expense_breakdowns for select to authenticated
using (public.current_user_has_permission('operating_expenses.view') and public.current_user_can_access_outlet(outlet_id));
create policy breakdown_add on public.operating_expense_breakdowns for insert to authenticated
with check (public.current_user_has_permission('operating_expenses.view')
  and public.current_user_has_permission('operating_expenses.edit') and public.current_user_can_access_outlet(outlet_id));
create policy breakdown_edit on public.operating_expense_breakdowns for update to authenticated
using (public.current_user_has_permission('operating_expenses.view')
  and public.current_user_has_permission('operating_expenses.edit') and public.current_user_can_access_outlet(outlet_id));
