create table factory_agent_programme.agent_contacts (
  programme_id uuid not null,
  agent_id uuid not null,
  id uuid not null,
  name text not null,
  phone text not null,
  email text,
  notes text,
  addresses jsonb not null,
  default_address_id uuid,
  revision integer not null default 1,
  archived_at timestamptz,
  primary key (programme_id, agent_id, id),
  foreign key (programme_id, agent_id) references factory_agent_programme.agents(programme_id, id)
);
alter table factory_agent_programme.agent_contacts enable row level security;
revoke all on factory_agent_programme.agent_contacts from public, anon, authenticated, service_role;
create index agent_contacts_active_order on factory_agent_programme.agent_contacts
  (programme_id, agent_id, lower(name), id) where archived_at is null;

-- Shipping and contact addresses share the existing Malaysian delivery validation.
create function factory_agent_programme.normalize_shipping_address(address jsonb)
returns jsonb language plpgsql immutable set search_path = pg_catalog, pg_temp as $$
declare normal jsonb;
begin
  if jsonb_typeof(address) is distinct from 'object'
    or exists(select from jsonb_each(case when jsonb_typeof(address)='object' then address else '{}'::jsonb end) a where jsonb_typeof(a.value)<>'string')
    or address-array['recipient','phone','line1','line2','city','state','postcode']<>'{}'::jsonb
    or coalesce(length(btrim(address->>'recipient')),0) not between 1 and 120
    or not coalesce((address->>'phone')~'^[+0-9() .-]{6,32}$',false)
    or coalesce(length(btrim(address->>'line1')),0) not between 1 and 160 or length(address->>'line2')>160
    or coalesce(length(btrim(address->>'city')),0) not between 1 and 80
    or coalesce(length(btrim(address->>'state')),0) not between 1 and 80
    or not coalesce((address->>'postcode')~'^[0-9]{5}$',false) then
    raise exception using errcode='22023',message='Enter a complete Malaysian delivery address, recipient and phone.';
  end if;
  select jsonb_object_agg(k,btrim(v)) into normal
    from jsonb_each_text(address) as parts(k,v) where nullif(btrim(v),'') is not null;
  return normal;
end;
$$;

create function factory_agent_programme.contact_json(p_contact factory_agent_programme.agent_contacts)
returns jsonb language sql stable set search_path = pg_catalog, pg_temp as $$
  select to_jsonb(p_contact)-array['programme_id','agent_id','archived_at'];
$$;

create function factory_agent_programme.agent_contact(p_programme uuid, p_agent uuid, p_action text, p_data jsonb)
returns jsonb language plpgsql set search_path = pg_catalog, pg_temp as $$
declare
  existing factory_agent_programme.agent_contacts;
  contact_id uuid := (p_data->>'id')::uuid;
  contact_name text := nullif(btrim(p_data->>'name'),'');
  contact_phone text := nullif(btrim(p_data->>'phone'),'');
  email_address text := nullif(lower(btrim(p_data->>'email')),'');
  contact_notes text := nullif(btrim(p_data->>'notes'),'');
  default_id uuid := (p_data->>'default_address_id')::uuid;
  normalized_addresses jsonb := '[]';
  entry jsonb;
  address_id uuid;
  address_label text;
  search text := lower(btrim(coalesce(p_data->>'q','')));
  digits text := regexp_replace(search,'[^0-9]','','g');
  page int := coalesce((p_data->>'page')::int,1);
  expected_revision int := (p_data->>'revision')::int;
  allowed_fields text[] := array['id','name','phone','email','notes','addresses','default_address_id'];
begin
  if p_action='contacts_list' then
    if length(search)>120 or page not between 1 and 1000 then
      raise exception using errcode='22023',message='Enter a shorter search or choose a valid page.';
    end if;
    return (
      with matches as (
        select id,name,phone,email,jsonb_array_length(addresses) as address_count
        from factory_agent_programme.agent_contacts
        where programme_id=p_programme and agent_id=p_agent and archived_at is null
          and (search='' or strpos(lower(name),search)>0 or strpos(lower(email),search)>0 or strpos(phone,search)>0
            or (length(digits)>=3 and search~'^[+0-9() .-]+$' and strpos(regexp_replace(phone,'[^0-9]','','g'),digits)>0))
        order by lower(name),id offset ((page-1)*25) limit 26
      )
      select jsonb_build_object('items',coalesce((
        select jsonb_agg(to_jsonb(items) order by lower(items.name),items.id)
        from (select * from matches order by lower(name),id limit 25) items
      ),'[]'),'has_more',count(*)>25) from matches
    );
  end if;

  if contact_id is null then
    raise exception using errcode='22023',message='Choose a contact.';
  end if;
  if p_action in ('contacts_edit','contacts_archive') then
    if expected_revision is null or expected_revision<1
      or (p_action='contacts_archive' and p_data-array['id','revision']<>'{}') then
      raise exception using errcode='22023',message='Reopen the contact before making changes.';
    end if;
  end if;
  if p_action='contacts_get' then
    select * into existing from factory_agent_programme.agent_contacts
      where (programme_id,agent_id,id)=(p_programme,p_agent,contact_id) and archived_at is null;
    if not found then raise exception using errcode='P0002',message='This contact is unavailable.'; end if;
    return factory_agent_programme.contact_json(existing);
  end if;
  if p_action in ('contacts_edit','contacts_archive') then
    select * into existing from factory_agent_programme.agent_contacts
      where (programme_id,agent_id,id)=(p_programme,p_agent,contact_id) for update;
    if not found or (existing.archived_at is not null and p_action<>'contacts_archive') then
      raise exception using errcode='P0002',message='This contact is unavailable.';
    end if;
    if existing.archived_at is not null then return jsonb_build_object('id',contact_id,'archived',true); end if;
    if existing.revision<>expected_revision then
      raise exception using errcode='55000',message='This contact changed. Close and reopen it before saving.';
    end if;
    if p_action='contacts_archive' then
      update factory_agent_programme.agent_contacts set archived_at=clock_timestamp(),revision=revision+1
        where (programme_id,agent_id,id)=(p_programme,p_agent,contact_id);
      return jsonb_build_object('id',contact_id,'archived',true);
    end if;
    allowed_fields := allowed_fields || 'revision'::text;
  end if;
  if p_action not in ('contacts_create','contacts_edit') or p_data-allowed_fields<>'{}'
    or jsonb_typeof(p_data->'name') is distinct from 'string'
    or coalesce(length(contact_name),0) not between 1 and 120
    or jsonb_typeof(p_data->'phone') is distinct from 'string'
    or not coalesce(contact_phone~'^[+0-9() .-]{6,32}$' and contact_phone~'[0-9]',false)
    or (p_data ? 'email' and jsonb_typeof(p_data->'email') not in ('string','null'))
    or (email_address is not null and (length(email_address)>254
      or email_address!~'^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$'))
    or (p_data ? 'notes' and jsonb_typeof(p_data->'notes') not in ('string','null'))
    or length(contact_notes)>1000 then
    raise exception using errcode='22023',message='Enter a name, valid phone number and optional email and notes.';
  end if;
  if jsonb_typeof(p_data->'addresses') is distinct from 'array' then
    raise exception using errcode='22023',message='Enter a valid list of delivery addresses.';
  end if;
  if jsonb_array_length(p_data->'addresses')>5 then
    raise exception using errcode='22023',message='Save at most five addresses per contact.';
  end if;
  for entry in select value from jsonb_array_elements(p_data->'addresses') loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'label') is distinct from 'string'
      or coalesce(length(btrim(entry->>'label')),0) not between 1 and 60 then
      raise exception using errcode='22023',message='Give each delivery address a label.';
    end if;
    address_id := (entry->>'id')::uuid;
    address_label := btrim(entry->>'label');
    if address_id is null or exists(select from jsonb_array_elements(normalized_addresses) e where (e->>'id')::uuid=address_id)
      or entry-array['id','label','line1','line2','city','state','postcode']<>'{}' then
      raise exception using errcode='22023',message='Enter distinct delivery addresses.';
    end if;
    normalized_addresses := normalized_addresses || (factory_agent_programme.normalize_shipping_address(
      (entry-array['id','label']) || jsonb_build_object('recipient',contact_name,'phone',contact_phone)
    )-array['recipient','phone'] || jsonb_build_object('id',address_id,'label',address_label));
  end loop;
  if (default_id is null and normalized_addresses<>'[]') or (default_id is not null and not exists(
    select from jsonb_array_elements(normalized_addresses) e where (e->>'id')::uuid=default_id
  )) then
    raise exception using errcode='22023',message='Choose a default delivery address.';
  end if;

  if p_action='contacts_edit' then
    update factory_agent_programme.agent_contacts c
      set name=contact_name,phone=contact_phone,email=email_address,notes=contact_notes,addresses=normalized_addresses,
        default_address_id=default_id,revision=c.revision+1
      where (c.programme_id,c.agent_id,c.id)=(p_programme,p_agent,contact_id)
      returning * into existing;
  else
    insert into factory_agent_programme.agent_contacts
      (programme_id,agent_id,id,name,phone,email,notes,addresses,default_address_id)
      values(p_programme,p_agent,contact_id,contact_name,contact_phone,email_address,contact_notes,normalized_addresses,default_id)
      on conflict do nothing returning * into existing;
    if not found then
      select * into existing from factory_agent_programme.agent_contacts
        where (programme_id,agent_id,id)=(p_programme,p_agent,contact_id);
      if existing.archived_at is not null or
        (existing.name,existing.phone,existing.email,existing.notes,existing.addresses,existing.default_address_id)
        is distinct from (contact_name,contact_phone,email_address,contact_notes,normalized_addresses,default_id) then
        raise exception using errcode='55000',message='This contact already exists. Refresh your contacts before trying again.';
      end if;
    end if;
  end if;
  return factory_agent_programme.contact_json(existing);
end;
$$;

revoke all on function factory_agent_programme.normalize_shipping_address(jsonb),
  factory_agent_programme.contact_json(factory_agent_programme.agent_contacts),
  factory_agent_programme.agent_contact(uuid,uuid,text,jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION factory_agent_programme.resolve_fulfilment(p_programme uuid, p_agent uuid, p_mode text, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  options jsonb := factory_agent_programme.fulfilment_options(p_programme,null);
  method text := p_input->>'method';
  address jsonb := p_input->'address';
  normal jsonb;
  rule text;
  recipient_email text:=nullif(lower(btrim(p_input->>'recipient_email')),'');
begin
  if p_input ? 'recipient_email' and (p_mode<>'dropshipping' or method is distinct from 'delivery'
    or jsonb_typeof(p_input->'recipient_email') is distinct from 'string'
    or recipient_email is null or length(recipient_email)>254
    or recipient_email!~'^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][^[:space:]@,;<>]+$') then
    raise exception using errcode='22023',message='Enter a valid customer delivery email or leave it blank.';
  end if;
  if p_mode='dropshipping' and (method is distinct from 'delivery' or p_input ? 'save_address') then
    raise exception using errcode='22023',message='Dropshipping requires the recipient’s delivery address. It cannot be saved as an agent address.';
  end if;
  if p_mode='referral' and p_input is null then return null; end if;
  -- Historical clients and unconfigured programmes retain the original order contract.
  if p_input is null and not exists(select from factory_agent_programme.fulfilment_settings where programme_id=p_programme) then
    return null;
  end if;
  if jsonb_typeof(p_input) is distinct from 'object' or method is null or method not in ('delivery','pickup') then
    raise exception using errcode='22023',message='Choose Delivery or Self Pickup.';
  end if;
  if method='pickup' then
    if options->>'pickup' is null then raise exception using errcode='22023',message='Self Pickup is not available for this programme.'; end if;
    return jsonb_build_object('method','pickup','pickup',options->'pickup','delivery_fee',0);
  end if;
  rule:=options#>>'{delivery,rule}';
  if rule is null then raise exception using errcode='22023',message='Delivery is not available for this programme.'; end if;
  normal:=factory_agent_programme.normalize_shipping_address(address);
  return jsonb_build_object('method','delivery','address',normal,'delivery_rule',rule,'delivery_fee',
    case rule when 'free' then 0 when 'fixed' then (options#>>'{delivery,fixed_fee}')::numeric end)
    || case when recipient_email is not null then jsonb_build_object('recipient_email',recipient_email) else '{}'::jsonb end;
end;
$function$
;

do $migration$
declare
  definition text;
  anchor text;
begin
  definition := pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
  anchor := $lock$  if p_action in ('register','accept_agreement','update_profile','account_change') then$lock$;
  if position(anchor in definition)=0 then raise exception 'Agent contact lock anchor changed'; end if;
  definition := replace(definition,anchor,$lock$
  if p_action in ('register','accept_agreement','update_profile','account_change',
    'contacts_create','contacts_edit','contacts_archive') then$lock$);
  anchor := '  v_policy := factory_agent_programme.applicable_policy(v_programme,v_now);';
  if position(anchor in definition)=0 then raise exception 'Agent contact authorization anchor changed'; end if;
  execute replace(definition, anchor, $contacts$
  if p_action in ('contacts_list','contacts_get','contacts_create','contacts_edit','contacts_archive') then
    return factory_agent_programme.agent_contact(v_programme,v_agent.id,p_action,p_data);
  end if;
$contacts$ || anchor);

  definition := pg_get_functiondef('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)'::regprocedure);
  anchor := '  if v_read then';
  if position(anchor in definition)=0 then raise exception 'Trade contact validation anchor changed'; end if;
  definition := replace(definition, anchor, $validation$
  if p_data ? 'save_contact' and (p_agent is null or p_action<>'order_submit'
    or p_data->>'mode' is distinct from 'dropshipping'
    or jsonb_typeof(p_data->'save_contact') is distinct from 'object'
    or (p_data->'save_contact')-'email'<>'{}'::jsonb) then
    raise exception using errcode='22023',message='Only Dropshipping checkout can save a new recipient contact.';
  end if;
$validation$ || anchor);
  anchor := '  select * into v_receipt from factory_agent_programme.trade_requests';
  if position(anchor in definition)=0 then raise exception 'Trade contact retry anchor changed'; end if;
  definition := replace(definition,anchor,$digest$
  if p_data ? 'save_contact' then
    v_payload:=jsonb_set(v_payload,'{save_contact}',to_jsonb(encode(sha256(convert_to((p_data->'save_contact')::text,'UTF8')),'hex')));
  end if;
$digest$ || anchor);
  anchor := '  insert into factory_agent_programme.trade_requests(programme_id,request_id,actor_id,actor_scope,action,payload,result)';
  if position(anchor in definition)=0 then raise exception 'Trade contact persistence anchor changed'; end if;
  execute replace(definition,anchor,$write$
  if p_data ? 'save_contact' then
    perform factory_agent_programme.agent_contact(p_programme,p_agent,'contacts_create',jsonb_build_object(
      'id',v_request,'name',f.snapshot#>>'{address,recipient}','phone',f.snapshot#>>'{address,phone}',
      'email',p_data#>'{save_contact,email}','default_address_id',v_request,
      'addresses',jsonb_build_array(((f.snapshot->'address')-array['recipient','phone'])
         || jsonb_build_object('id',v_request,'label','Delivery'))
    ))
    from factory_agent_programme.trade_fulfilments f
    join factory_agent_programme.trade_orders o on o.id=f.order_id
    where o.id=(v_result->>'id')::uuid and (o.programme_id,o.agent_id,o.mode)=(p_programme,p_agent,'dropshipping');
    if not found then raise exception 'Contact checkout requires a recipient snapshot'; end if;
  end if;
$write$ || anchor);
end;
$migration$;
