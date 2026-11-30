-- Run only against the verified Staging ref. Safe to repeat after the entity directory is completed.
do $$
declare
 draft factory_agent_programme.policies; sku public.factory_finished_goods; operator_id uuid; products jsonb; proposed jsonb;
begin
 select p.* into strict draft from factory_agent_programme.policies p join factory_agent_programme.programmes g on g.id=p.programme_id
 where g.slug='idamans' and p.published_at is null for update of p;
 select * into strict sku from public.factory_finished_goods s where s.product_code='S40' and s.status='active'
 and s.product_name='Dried Shrimp Sambal - 120g Pack' and factory_agent_programme.is_idamans_retail_pack(s);
 select (array_agg(e.id))[1] into operator_id from public.legal_entities e where e.is_active and
 regexp_replace(lower(e.legal_company_name),'[^a-z0-9]','','g')='idamansfoodindustrysdnbhd' having count(*)=1;
 select coalesce(jsonb_agg(item),'[]') into products from jsonb_array_elements(draft.settings->'products') item where item->>'sku_id'<>sku.id::text;
 proposed:=jsonb_set(jsonb_set(draft.settings,'{products}',products || jsonb_build_array(
 coalesce((select item from jsonb_array_elements(draft.settings->'products') item where item->>'sku_id'=sku.id::text),
 jsonb_build_object('sku_id',sku.id,'overrides','{}'::jsonb)) || jsonb_build_object('reference_price',13.90,'retail_pack_confirmed',true))),
 '{agent_referral,wholesale_sell_through}','true');
 perform factory_agent_programme.validate_settings(proposed);
 update factory_agent_programme.policies set legal_entity_id=operator_id,settings=proposed,revision=revision+1
 where id=draft.id and published_at is null and (legal_entity_id,settings) is distinct from (operator_id,proposed);
end $$;
