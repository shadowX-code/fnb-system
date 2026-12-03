set local lock_timeout='3s';

-- Keep the legacy address key so checkout's existing save-on-submit upsert still works.
alter table factory_agent_programme.saved_delivery_addresses
  add column id uuid not null default gen_random_uuid(),
  add column revision int not null default 1,
  add unique (programme_id,agent_id,id);

create function factory_agent_programme.manage_delivery_address(p_programme uuid,p_agent uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
  entry factory_agent_programme.saved_delivery_addresses;
  entry_id uuid := (p_data->>'id')::uuid;
  expected_revision int := (p_data->>'revision')::int;
  normalized jsonb;
begin
  if p_agent is null then raise insufficient_privilege; end if;
  if p_action='contacts_my_list' and p_data='{}' then
    return (select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'address',a.address)
      order by a.last_used_at desc,a.id),'[]'::jsonb)
      from factory_agent_programme.saved_delivery_addresses a
      where (a.programme_id,a.agent_id)=(p_programme,p_agent));
  end if;
  if entry_id is null
    or (p_action='contacts_my_create' and p_data-array['id','address']<>'{}')
    or (p_action='contacts_my_edit' and p_data-array['id','address','revision']<>'{}')
    or (p_action='contacts_my_remove' and p_data-array['id','revision']<>'{}')
    or (p_action in ('contacts_my_edit','contacts_my_remove') and coalesce(expected_revision,0)<1)
    or p_action not in ('contacts_my_create','contacts_my_edit','contacts_my_remove') then
    raise exception using errcode='22023',message='Choose a saved address and check the details.';
  end if;
  if p_action<>'contacts_my_remove' then
    normalized:=factory_agent_programme.normalize_shipping_address(p_data->'address');
    if normalized->>'phone'!~'[0-9]' then
      raise exception using errcode='22023',message='Enter a valid recipient phone number.';
    end if;
  end if;
  if p_action='contacts_my_create' then
    insert into factory_agent_programme.saved_delivery_addresses(programme_id,agent_id,id,address)
      values(p_programme,p_agent,entry_id,normalized)
      on conflict do nothing returning * into entry;
    if not found then
      select a.* into entry from factory_agent_programme.saved_delivery_addresses a
      where (a.programme_id,a.agent_id)=(p_programme,p_agent) and (a.id=entry_id or a.address=normalized)
      order by (a.id=entry_id) desc limit 1;
      if not found or entry.address is distinct from normalized then
        raise exception using errcode='55000',message='This address changed. Refresh My Addresses before trying again.';
      end if;
    end if;
  else
    select a.* into entry from factory_agent_programme.saved_delivery_addresses a
      where (a.programme_id,a.agent_id,a.id)=(p_programme,p_agent,entry_id) for update;
    if not found then
      if p_action='contacts_my_remove' then return jsonb_build_object('id',entry_id,'removed',true); end if;
      raise exception using errcode='P0002',message='This saved address is unavailable.';
    end if;
    if entry.revision<>expected_revision and
      not (p_action='contacts_my_edit' and entry.revision-1=expected_revision and entry.address=normalized) then
      raise exception using errcode='55000',message='This address changed. Reopen it before saving.';
    end if;
    if p_action='contacts_my_remove' then
      delete from factory_agent_programme.saved_delivery_addresses a where (a.programme_id,a.agent_id,a.id)=(p_programme,p_agent,entry_id);
      return jsonb_build_object('id',entry_id,'removed',true);
    elsif entry.address is distinct from normalized then
      update factory_agent_programme.saved_delivery_addresses a
        set address=normalized,revision=a.revision+1
        where (a.programme_id,a.agent_id,a.id)=(p_programme,p_agent,entry_id) returning * into entry;
    end if;
  end if;
  return jsonb_build_object('id',entry.id,'revision',entry.revision,'address',entry.address);
exception when unique_violation then
  raise exception using errcode='55000',message='This address is already in My Addresses.';
end;
$$;

revoke all on function factory_agent_programme.manage_delivery_address(uuid,uuid,text,jsonb)
  from public,anon,authenticated,service_role;

do $migration$
declare
  definition text := pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
  lock_anchor text := $old$    'contacts_create','contacts_edit','contacts_archive') then$old$;
  contact_anchor text := $old$  if p_action in ('contacts_list','contacts_get','contacts_create','contacts_edit','contacts_archive') then$old$;
begin
  if strpos(definition,lock_anchor)=0 or strpos(definition,contact_anchor)=0 then
    raise exception 'Agent address authorization anchors changed';
  end if;
  definition:=replace(definition,lock_anchor,$new$    'contacts_create','contacts_edit','contacts_archive',
    'contacts_my_create','contacts_my_edit','contacts_my_remove') then$new$);
  execute replace(definition,contact_anchor,$new$  if p_action in ('contacts_my_list','contacts_my_create','contacts_my_edit','contacts_my_remove') then
    return factory_agent_programme.manage_delivery_address(v_programme,v_agent.id,p_action,p_data);
  end if;
  if p_action in ('contacts_list','contacts_get','contacts_create','contacts_edit','contacts_archive') then$new$);
end;
$migration$;
