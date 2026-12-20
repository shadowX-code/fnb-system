-- NULL organization rows are immutable defaults for outlets without a tenant.
create table public.operating_expense_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id),
  name text not null check (length(name) between 1 and 80),
  original_name text,
  active boolean not null default true,
  revision bigint not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (organization_id, original_name)
);
create unique index opex_category_name on public.operating_expense_categories
  (organization_id, lower(name)) nulls not distinct;
alter table public.operating_expense_categories enable row level security;
revoke all on public.operating_expense_categories from public, anon, authenticated;

insert into public.operating_expense_categories(name, original_name)
select n,n from unnest(array['Labour','Rent','Marketing','Utilities','Repairs & Maintenance','One-off Expenses']) n;

create function public.seed_opex_categories() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.operating_expense_categories(organization_id,name,original_name)
  select new.id,name,name from public.operating_expense_categories where organization_id is null;
  return new;
end $$;
revoke all on function public.seed_opex_categories() from public,anon,authenticated;
create trigger seed_opex_categories after insert on public.organizations
for each row execute function public.seed_opex_categories();
insert into public.operating_expense_categories(organization_id,name,original_name)
select o.id,c.name,c.name from public.organizations o cross join public.operating_expense_categories c
where c.organization_id is null;

create function public.opex_categories(p_outlet_id uuid, p_action text default 'list',
  p_id uuid default null, p_revision bigint default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  org uuid;
  allowed boolean;
  cleaned text := btrim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
  changed uuid;
begin
  if auth.uid() is null or not coalesce(public.current_user_has_permission('operating_expenses.view')
    and public.current_user_can_access_outlet(p_outlet_id),false)
    or not exists(select from public.outlets where id=p_outlet_id) then
    raise insufficient_privilege;
  end if;
  select organization_id into org from public.organization_outlets where outlet_id=p_outlet_id for share;
  allowed := coalesce(public.current_user_has_permission('operating_expenses.edit'),false)
    and exists(select from public.organization_memberships m join public.employees e on e.id=m.employee_id
      where m.organization_id=org and e.auth_user_id=auth.uid() and e.access_state='active'
      and e.enable_system_login and coalesce(e.is_active,true));
  if p_action <> 'list' then
    if not allowed then raise insufficient_privilege; end if;
    if p_action in ('create','rename') and coalesce(length(cleaned),0) not between 1 and 80 then
      raise exception 'Enter a category name of 1 to 80 characters.';
    end if;
    if p_action='create' then
      insert into public.operating_expense_categories(organization_id,name,updated_by)
      values(org,cleaned,auth.uid()) returning id into changed;
    elsif p_action in ('rename','deactivate','activate') then
      update public.operating_expense_categories set
        name=case when p_action='rename' then cleaned else name end,
        active=case when p_action='rename' then active else p_action='activate' end,
        revision=revision+1, updated_by=auth.uid(), updated_at=now()
      where id=p_id and organization_id=org and revision=p_revision returning id into changed;
    end if;
    if changed is null then raise exception 'Category changed. Reopen the breakdown and try again.'; end if;
  end if;
  return jsonb_build_object('canManage',allowed,'mapped',org is not null,'changed',changed,
    'categories',(select jsonb_agg(jsonb_build_object('id',id,'name',name,'original',original_name,
       'active',active,'revision',revision) order by lower(name))
       from public.operating_expense_categories where organization_id is not distinct from org));
exception when unique_violation then raise exception 'Category already exists. Check inactive categories too.';
end $$;
revoke all on function public.opex_categories(uuid,text,uuid,bigint,text) from public,anon;
grant execute on function public.opex_categories(uuid,text,uuid,bigint,text) to authenticated;

-- Resolve legacy labels without rewriting any saved lines or advancing their revisions.
create or replace function public.validate_operating_expense_breakdown()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  org uuid;
  item jsonb;
  cat public.operating_expense_categories;
  result jsonb := '[]';
  previous jsonb := case when tg_op='UPDATE' then old.items else '[]'::jsonb end;
begin
  if auth.uid() is null or not coalesce(public.current_user_has_permission('operating_expenses.view')
    and public.current_user_has_permission('operating_expenses.edit')
    and public.current_user_can_access_outlet(new.outlet_id),false) then raise insufficient_privilege; end if;
  select organization_id into org from public.organization_outlets where outlet_id=new.outlet_id for share;
  for item in select value from jsonb_array_elements(new.items) loop
    if jsonb_typeof(item) <> 'object'
      or item - array['category_id','category','amount','note'] <> '{}'::jsonb
      or jsonb_typeof(item->'amount') is distinct from 'number'
      or (item->>'amount') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$'
      or (item ? 'note' and jsonb_typeof(item->'note') <> 'string')
    then raise exception 'Invalid operating expense breakdown item' using errcode='23514'; end if;

    select * into cat from public.operating_expense_categories
      where organization_id is not distinct from org and
      case when item ? 'category_id' then id=(item->>'category_id')::uuid
           else original_name=item->>'category' end for share;
    if not found then raise exception 'Unknown expense category.'; end if;
    if not cat.active and
      (select count(*) from jsonb_array_elements(result) x where x->>'category_id'=cat.id::text) >=
      (select count(*) from jsonb_array_elements(previous) x where x->>'category_id'=cat.id::text
        or (not x ? 'category_id' and x->>'category'=cat.original_name))
    then raise exception 'Category is inactive. Select an active category.'; end if;
    result := result || jsonb_build_array(item || jsonb_build_object('category_id',cat.id,'category',cat.name));
  end loop;
  if org is null then
    select coalesce(jsonb_agg(x - 'category_id' order by pos),'[]') into result
    from jsonb_array_elements(result) with ordinality as lines(x,pos);
  end if;
  new.items := result;
  new.revision := case when tg_op = 'INSERT' then 1 else old.revision + 1 end;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.validate_operating_expense_breakdown() from public,anon,authenticated;
