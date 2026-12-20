-- A first-use marker survives line removal. Its FK serializes deletion with concurrent saves.
create table public.opex_category_usage (
  category_id uuid primary key references public.operating_expense_categories(id) on delete restrict
);
create table public.opex_category_deletions (
  category_id uuid primary key,
  organization_id uuid not null,
  name text not null,
  deleted_by uuid not null,
  deleted_at timestamptz not null default now()
);
alter table public.opex_category_usage enable row level security;
alter table public.opex_category_deletions enable row level security;
revoke all on public.opex_category_usage,public.opex_category_deletions from public,anon,authenticated;

create function public.track_opex_category_usage() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.opex_category_usage(category_id)
  select distinct (line->>'category_id')::uuid from jsonb_array_elements(new.items) line
  where line ? 'category_id' on conflict do nothing;
  return new;
end $$;
revoke all on function public.track_opex_category_usage() from public,anon,authenticated;
create trigger track_opex_category_usage after insert or update of items on public.operating_expense_breakdowns
for each row execute function public.track_opex_category_usage();

-- Legacy name-only lines refer exclusively to protected defaults.
insert into public.opex_category_usage(category_id)
select distinct (line->>'category_id')::uuid
from public.operating_expense_breakdowns b cross join lateral jsonb_array_elements(b.items) line
where line ? 'category_id' on conflict do nothing;

create or replace function public.opex_categories(p_outlet_id uuid, p_action text default 'list',
  p_id uuid default null, p_revision bigint default null, p_name text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  org uuid;
  allowed boolean;
  cleaned text := btrim(regexp_replace(p_name,'[[:space:]]+',' ','g'));
  changed uuid;
  may_delete boolean;
  removed public.operating_expense_categories;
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
  may_delete := allowed and coalesce(public.current_user_has_permission('operating_expenses.delete'),false);
  if p_action <> 'list' then
    if not allowed then raise insufficient_privilege; end if;
    if p_action in ('create','rename') and coalesce(length(cleaned),0) not between 1 and 80 then
      raise exception 'Enter a category name of 1 to 80 characters.';
    end if;
    if p_action='create' then
      insert into public.operating_expense_categories(organization_id,name,updated_by)
      values(org,cleaned,auth.uid()) returning id into changed;
    elsif p_action='delete' then
      if not may_delete then raise insufficient_privilege; end if;
      delete from public.operating_expense_categories
      where id=p_id and organization_id=org and original_name is null and revision=p_revision
      returning * into removed;
      if not found then raise exception 'Only unchanged, unused custom categories can be deleted.'; end if;
      changed := removed.id;
      insert into public.opex_category_deletions(category_id,organization_id,name,deleted_by)
      values(changed,org,removed.name,auth.uid());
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
       'canDelete',may_delete and original_name is null and not exists(
         select from public.opex_category_usage u where u.category_id=operating_expense_categories.id),
       'active',active,'revision',revision) order by lower(name))
       from public.operating_expense_categories where organization_id is not distinct from org));
exception when foreign_key_violation then raise exception 'This category has been used. Deactivate it instead.';
when unique_violation then raise exception 'Category already exists. Check inactive categories too.';
end $$;
revoke all on function public.opex_categories(uuid,text,uuid,bigint,text) from public,anon;
grant execute on function public.opex_categories(uuid,text,uuid,bigint,text) to authenticated;
