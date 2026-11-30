-- Retail receipts are sales evidence. They do not move stock or create a second trade or rebate.
create table factory_agent_programme.retail_receipts (
 id uuid primary key default gen_random_uuid(), order_item_id uuid not null references factory_agent_programme.trade_order_items(id),
 programme_id uuid not null, agent_id uuid not null, sku_id uuid not null references public.factory_finished_goods(id),
 reference text not null check(length(reference) between 3 and 100),
 sold_on date not null, packs integer not null check(packs>0), evidence text not null check(length(evidence) between 5 and 500),
 status text not null default 'submitted' check(status in ('submitted','approved','rejected')),
 submitted_at timestamptz not null default now(), reviewed_at timestamptz, reviewed_by uuid references public.employees(id),
 review_note text, foreign key(programme_id,agent_id) references factory_agent_programme.agents(programme_id,id)
);
create unique index retail_receipt_source on factory_agent_programme.retail_receipts(programme_id,agent_id,sku_id,lower(btrim(reference)));
create index retail_receipt_line on factory_agent_programme.retail_receipts(order_item_id);
create table factory_agent_programme.retail_refunds (
 id uuid primary key default gen_random_uuid(), receipt_id uuid not null references factory_agent_programme.retail_receipts(id),
 packs integer not null check(packs>0), reason text not null, recorded_by uuid not null references public.employees(id),
 recorded_at timestamptz not null default now()
);
create index retail_refunds_receipt on factory_agent_programme.retail_refunds(receipt_id);
alter table factory_agent_programme.retail_receipts enable row level security;
alter table factory_agent_programme.retail_refunds enable row level security;
revoke all on factory_agent_programme.retail_receipts,factory_agent_programme.retail_refunds from public,anon,authenticated,service_role;

create view factory_agent_programme.retail_evidence as
with lines as (
 select r.*,greatest(0,r.packs-coalesce((select sum(j.packs) from factory_agent_programme.retail_refunds j where j.receipt_id=r.id),0)) net
 from factory_agent_programme.retail_receipts r where r.status='approved'
), allocated as (
 select l.*,coalesce(sum(net) over(partition by order_item_id order by reviewed_at,id rows between unbounded preceding and 1 preceding),0) earlier from lines l
)
select f.programme_id,f.agent_id,'wholesale'::text mode,a.id source_id,a.reviewed_at eligible_at,
 least(a.net,greatest(0,f.quantity_packs-a.earlier)) quantity_packs,
 least(a.net,greatest(0,f.quantity_packs-a.earlier))*i.unit_price net_product_amount,f.policy_id,f.price_snapshot
from allocated a join factory_agent_programme.trade_earnings f on f.source_id=a.order_item_id and f.agent_id=a.agent_id and f.programme_id=a.programme_id and f.mode='wholesale'
join factory_agent_programme.trade_order_items i on i.id=f.source_id
where a.net>0 and f.quantity_packs>a.earlier;

create view factory_agent_programme.referral_evidence as
select f.* from factory_agent_programme.trade_earnings f join factory_agent_programme.policies p on p.id=f.policy_id
where f.mode<>'wholesale' or not coalesce((p.settings#>>'{agent_referral,wholesale_sell_through}')::boolean,false)
union all select e.* from factory_agent_programme.retail_evidence e;
revoke all on factory_agent_programme.retail_evidence,factory_agent_programme.referral_evidence from public,anon,authenticated,service_role;

create function factory_agent_programme.retail_command(g uuid,member uuid,operator_id uuid,action text,d jsonb,at_time timestamptz)
returns jsonb language plpgsql set search_path=pg_catalog,pg_temp as $$
declare
 o factory_agent_programme.trade_orders; line factory_agent_programme.trade_order_items;
 receipt factory_agent_programme.retail_receipts; amount integer; capacity numeric; booked numeric;
 note text:=btrim(d->>'reason'); sale_day date; ref text:=btrim(d->>'reference');
begin
 select * into o from factory_agent_programme.trade_orders where id=(d->>'id')::uuid and programme_id=g
   and (member is null or agent_id=member) and mode='wholesale' and status='delivered';
 if o.id is null then raise exception using errcode='P0002',message='Eligible wholesale order unavailable.'; end if;
 if not exists(select from factory_agent_programme.policies p where p.id=o.policy_id and p.settings#>>'{agent_referral,wholesale_sell_through}'='true') then
   raise exception using errcode='55000',message='Retail reporting is unavailable under this order policy.'; end if;
 if action='retail_submit' then
   if member is null then raise exception using errcode='42501',message='An Agent must submit their own evidence.'; end if;
   if not factory_agent_programme.valid_number(d->'packs',1,1000000,0) or coalesce(length(ref),0) not between 3 and 100
     or coalesce(length(btrim(d->>'evidence')),0) not between 5 and 500 then raise exception using errcode='22023',message='Enter the pack quantity, receipt reference and supporting evidence.'; end if;
   sale_day:=(d->>'sold_on')::date;
   if sale_day is null or sale_day<factory_agent_programme.business_day(o.delivered_at) or sale_day>factory_agent_programme.business_day(at_time) then raise exception using errcode='22023',message='Enter a sale date between delivery and today.'; end if;
   select * into line from factory_agent_programme.trade_order_items where id=(d->>'line_id')::uuid and order_id=o.id;
   amount:=(d->>'packs')::integer;
 else
   if operator_id is null then raise exception using errcode='42501',message='Factory review is required.'; end if;
   select r.* into receipt from factory_agent_programme.retail_receipts r join factory_agent_programme.trade_order_items i on i.id=r.order_item_id
    where r.id=(d->>'receipt_id')::uuid and i.order_id=o.id and r.programme_id=g;
   if receipt.id is null then raise exception using errcode='P0002',message='Receipt unavailable.'; end if;
   if coalesce(length(note),0) not between 3 and 500 then raise exception using errcode='22023',message='Enter the review or refund evidence reference.'; end if;
   select * into line from factory_agent_programme.trade_order_items where id=receipt.order_item_id;
   if action='retail_refund' then
     if receipt.status<>'approved' or not factory_agent_programme.valid_number(d->'packs',1,receipt.packs,0) then raise exception using errcode='22023',message='Check the approved receipt and refund quantity.'; end if;
     amount:=(d->>'packs')::integer;
     if amount+coalesce((select sum(j.packs) from factory_agent_programme.retail_refunds j where j.receipt_id=receipt.id),0)>receipt.packs then raise exception using errcode='55000',message='Refund exceeds verified packs.'; end if;
     insert into factory_agent_programme.retail_refunds(receipt_id,packs,reason,recorded_by) values(receipt.id,amount,note,operator_id);
     return jsonb_build_object('id',receipt.id,'status','refund_recorded');
   end if;
   if receipt.status<>'submitted' then raise exception using errcode='55000',message='Receipt was already reviewed.'; end if;
   amount:=receipt.packs;
 end if;
 if action in ('retail_submit','retail_approve') then
   select quantity_packs into capacity from factory_agent_programme.trade_earnings where mode='wholesale' and source_id=line.id;
   select coalesce(sum(r.packs-coalesce((select sum(j.packs) from factory_agent_programme.retail_refunds j where j.receipt_id=r.id),0)),0)
     into booked from factory_agent_programme.retail_receipts r where r.order_item_id=line.id and r.id is distinct from receipt.id
     and (r.status='approved' or (action='retail_submit' and r.status='submitted'));
   if capacity is null or amount+booked>capacity then raise exception using errcode='55000',message='Insufficient delivered, paid and unreported packs.'; end if;
 end if;
 if action='retail_submit' then
   insert into factory_agent_programme.retail_receipts(order_item_id,programme_id,agent_id,sku_id,reference,sold_on,packs,evidence,submitted_at)
    values(line.id,g,member,line.sku_id,ref,sale_day,amount,btrim(d->>'evidence'),at_time) returning * into receipt;
 else
   update factory_agent_programme.retail_receipts set status=case when action='retail_approve' then 'approved' else 'rejected' end,
    reviewed_at=at_time,reviewed_by=operator_id,review_note=note where id=receipt.id returning * into receipt;
 end if;
 return jsonb_build_object('id',receipt.id,'status',receipt.status);
end $$;
revoke all on function factory_agent_programme.retail_command(uuid,uuid,uuid,text,jsonb,timestamptz) from public,anon,authenticated,service_role;

-- Extend existing checked entry points, retaining trade locks, actor validation and idempotency.
do $$ declare f text; old text;
begin
 f:=pg_get_functiondef('factory_agent_programme.trade_call(uuid,uuid,uuid,text,jsonb)'::regprocedure);
 old:='v_result := factory_agent_programme.trade_write(';
 if strpos(f,old)=0 then raise exception 'Unexpected trade authority'; end if;
 f:=replace(f,'''order_list'',''order_detail'',''order_submit''','''order_list'',''order_detail'',''retail_submit'',''order_submit''');
 f:=replace(f,old,'if p_action in (''retail_submit'',''retail_approve'',''retail_reject'',''retail_refund'') then
 v_result:=factory_agent_programme.retail_command(p_programme,p_agent,p_actor,p_action,p_data,v_now);
 else '||old);
 f:=replace(f,'p_data,v_request,v_now);','p_data,v_request,v_now); end if;');execute f;
 f:=pg_get_functiondef('public.factory_agentship_portal(text,text,text,text,text,text,jsonb)'::regprocedure);
 execute replace(f,'''order_detail'',''order_submit''','''order_detail'',''retail_submit'',''order_submit''');
 f:=pg_get_functiondef('factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure);
 old:='from factory_agent_programme.trade_orders o';
 if strpos(f,old)=0 then raise exception 'Unexpected order projection'; end if;
 execute replace(f,old,$p$|| jsonb_build_object('retail_reporting',o.mode='wholesale' and o.status='delivered' and p.status='verified' and
    exists(select from factory_agent_programme.policies pol where pol.id=o.policy_id and pol.settings#>>'{agent_referral,wholesale_sell_through}'='true'),
    'retail_receipts',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'line_id',r.order_item_id,'reference',r.reference,
      'packs',r.packs,'sold_on',r.sold_on,'status',r.status,'evidence',r.evidence,'review_note',r.review_note,
      'refunded_packs',coalesce((select sum(j.packs) from factory_agent_programme.retail_refunds j where j.receipt_id=r.id),0))
      order by r.submitted_at desc),'[]') from factory_agent_programme.retail_receipts r join factory_agent_programme.trade_order_items i
      on i.id=r.order_item_id where i.order_id=o.id)) from factory_agent_programme.trade_orders o$p$);
 f:=pg_get_functiondef('factory_agent_programme.validate_settings(jsonb)'::regprocedure);
 execute replace(f,'(p_settings->''agent_referral'')-''minimum_personal_packs''',
   '(p_settings->''agent_referral'' ? ''wholesale_sell_through'' and jsonb_typeof(p_settings#>''{agent_referral,wholesale_sell_through}'') is distinct from ''boolean'') or (p_settings->''agent_referral'')-array[''wholesale_sell_through'',''minimum_personal_packs'']');
 f:=pg_get_functiondef('factory_agent_programme.direct_reward_lines(uuid,uuid,date)'::regprocedure);
 execute replace(f,'join factory_agent_programme.trade_earnings f','join factory_agent_programme.referral_evidence f');
end $$;

create or replace function factory_agent_programme.verified_personal_packs(p_programme uuid,p_agent uuid,p_month date)
returns numeric language sql stable set search_path=pg_catalog,pg_temp as $$
 select coalesce(sum(quantity_packs),0) from (
  select programme_id,agent_id,eligible_at,quantity_packs from factory_agent_programme.trade_earnings where mode in ('consignment','referral')
  union all select programme_id,agent_id,eligible_at,quantity_packs from factory_agent_programme.retail_evidence
 ) sales where programme_id=p_programme and agent_id=p_agent and eligible_at >= (p_month::timestamp at time zone 'Asia/Kuala_Lumpur')
 and eligible_at < ((p_month+interval '1 month') at time zone 'Asia/Kuala_Lumpur');
$$;

do $$ declare f text;
begin
 f:=pg_get_functiondef('factory_agent_programme.simulate(uuid,uuid,jsonb,timestamptz)'::regprocedure);
 f:=replace(f,'''average_packs'',''direct_mode'']','''average_packs'',''direct_mode'',''verified_wholesale'']');
 f:=replace(f,'channel text:=','verified numeric:=0; channel text:=');
 f:=replace(f,'rank_packs:=w+c+', $body$if p_data ? 'verified_wholesale' then
   if pol.settings#>>'{agent_referral,wholesale_sell_through}' is distinct from 'true' or
      not factory_agent_programme.valid_number(p_data->'verified_wholesale',0,w,0) then
     raise exception using errcode='22023',message='Verified wholesale packs must be part of the wholesale volume under a retail evidence policy.';
   end if;
   verified:=(p_data->>'verified_wholesale')::numeric;
 end if;
 rank_packs:=w+c+$body$);
 execute replace(replace(replace(f,'pol.settings,c+r)','pol.settings,c+r+verified)'),'''verified_packs'',c+r','''verified_packs'',c+r+verified'),'coalesce(c+r>=','coalesce(c+r+verified>=');
 f:=pg_get_functiondef('public.factory_agent_portal_v1(text,text,text,text,text,jsonb)'::regprocedure);
 execute replace(f,'''agent_referral_minimum'',v_policy.settings','''wholesale_sell_through'',coalesce((v_policy.settings#>>''{agent_referral,wholesale_sell_through}'')::boolean,false),''agent_referral_minimum'',v_policy.settings');
end $$;

create function factory_agent_programme.check_idamans_operator() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if exists(select from factory_agent_programme.programmes where id=new.programme_id and slug='idamans')
 and (not exists(select from public.legal_entities where id=new.legal_entity_id and is_active
 and regexp_replace(lower(legal_company_name),'[^a-z0-9]','','g')='idamansfoodindustrysdnbhd')
 or (new.settings ? 'agent_referral' and new.settings#>>'{agent_referral,wholesale_sell_through}' is distinct from 'true')) then
 raise exception using errcode='55000',message='Confirm the Idamans operating entity and wholesale retail evidence policy before publication.';
 end if;
 return new;
end $$;
create trigger confirm_idamans_publication before insert or update of published_at on factory_agent_programme.policies
 for each row when(new.published_at is not null) execute function factory_agent_programme.check_idamans_operator();
revoke all on function factory_agent_programme.check_idamans_operator() from public,anon,authenticated,service_role;
