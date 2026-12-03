-- The reviewing operator identifies the original third-party receipt independently of the agent's label.
alter table factory_agent_programme.retail_receipts add column verified_reference text;
create unique index retail_verified_sale_once on factory_agent_programme.retail_receipts
 (programme_id,sku_id,lower(btrim(verified_reference))) where verified_reference is not null;
do $$ declare f text:=pg_get_functiondef('factory_agent_programme.retail_command(uuid,uuid,uuid,text,jsonb,timestamptz)'::regprocedure);
begin
 if strpos(f,'update factory_agent_programme.retail_receipts set status=case')=0 then raise exception 'Unexpected receipt review authority'; end if;
 f:=replace(f,'update factory_agent_programme.retail_receipts set status=case',$b$
   if action='retail_approve' then
     if coalesce(length(btrim(d->>'verified_reference')),0) not between 5 and 160 then
       raise exception using errcode='22023',message='Enter the original seller and paid transaction reference.';
     end if;
     if exists(select from factory_agent_programme.trade_orders t where t.programme_id=g
        and lower(t.number) in (lower(btrim(d->>'verified_reference')),lower(receipt.reference))) then
       raise exception using errcode='22023',message='A FeedX trade document is not an independent end-customer receipt.';
     end if;
   end if;
   update factory_agent_programme.retail_receipts set verified_reference=case when action='retail_approve' then btrim(d->>'verified_reference') end,status=case$b$);
 execute f;
end $$;

do $$ declare f text:=pg_get_functiondef('factory_agent_programme.trade_order_json(uuid,boolean)'::regprocedure);
begin
 if strpos(f,'''review_note'',r.review_note')=0 then raise exception 'Unexpected order receipt projection'; end if;
 execute replace(f,'''review_note'',r.review_note','''review_note'',r.review_note,''verified_reference'',case when p_admin then r.verified_reference end');
end $$;
