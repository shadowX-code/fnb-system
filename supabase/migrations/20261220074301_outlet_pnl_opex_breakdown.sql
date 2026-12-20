-- One monthly snapshot. Keep Reporting's scope and the stricter breakdown read contract.
create function public.outlet_pnl_opex_breakdown(p_outlet_id uuid, p_year integer, p_month integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  details boolean := coalesce(public.current_user_has_permission('operating_expenses.view'), false);
  result jsonb;
begin
  if auth.uid() is null or not coalesce(public.current_user_has_permission('outlet_pnl.view'), false) then
    raise insufficient_privilege;
  end if;
  if p_year is null or p_month is null or p_year not between 2000 and 2100 or p_month not between 1 and 12 then
    raise exception 'Invalid OpEx period.';
  end if;

  select jsonb_build_object('details',details,'outlets',jsonb_agg(jsonb_build_object(
    'id',s.outlet_id,'name',s.outlet_name,'amount',e.amount,
    'remark',case when details then e.remark end,
    'items',case when details then coalesce((
      select jsonb_agg(jsonb_build_object(
        'category',coalesce(c.name, line->>'category'),
        'category_id',case when c.original_name is null then line->>'category_id' end,
        'amount',line->'amount','note',line->>'note') order by pos)
      from jsonb_array_elements(b.items) with ordinality as lines(line,pos)
      left join public.operating_expense_categories c
        on c.organization_id is not distinct from oo.organization_id
        and case when line ? 'category_id' then c.id=(line->>'category_id')::uuid
                 else c.original_name=line->>'category' end
    ),'[]'::jsonb) end
  ) order by s.outlet_name, s.outlet_id)) into result
  from public.reporting_scope_outlets(p_outlet_id) s
  left join public.operating_expenses e
    on e.outlet_id=s.outlet_id and e.year=p_year and e.month=p_month
  left join public.operating_expense_breakdowns b
    on details and b.outlet_id=e.outlet_id and b.year=e.year and b.month=e.month
  left join public.organization_outlets oo on details and oo.outlet_id=s.outlet_id;
  return result;
end $$;
revoke all on function public.outlet_pnl_opex_breakdown(uuid,integer,integer) from public,anon;
grant execute on function public.outlet_pnl_opex_breakdown(uuid,integer,integer) to authenticated;
