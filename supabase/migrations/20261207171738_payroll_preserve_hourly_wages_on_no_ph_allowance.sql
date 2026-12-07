-- Zero additional PH allowance must not zero approved hourly base wages.
-- The PH quote owns the day contribution for preview, approval and calculation.
do $migration$
declare
  definition text:=pg_get_functiondef('public.payroll_ph_treatment_quote(uuid,uuid,date,jsonb)'::regprocedure);
  anchor text:=$anchor$ if p_intent->>'treatment_model' is distinct from 'unified_v1' then return q;end if;$anchor$;
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected PH quote contract'; end if;
  execute replace(definition,anchor,$patch$ if p_intent->>'treatment'='none'
   and c#>>'{compensation,pay_basis}'='hourly'
   and coalesce((t->>'approved_minutes')::integer,0)>0
   and jsonb_array_length(q->'issues')=0
 then
   regular:=payroll_price_time((c#>>'{compensation,id}')::uuid,(t->>'id')::uuid,
     'regular',(t->>'approved_minutes')::integer,p_day);
   if regular is null then
     q:=jsonb_set(q,'{issues}',(q->'issues')||jsonb_build_array('missing_regular_rule'));
   else
     regular:=jsonb_set(regular,'{source,ph_treatment}','"none"'::jsonb,true);
     q:=jsonb_set(q,'{lines}',(q->'lines')||jsonb_build_array(regular));
   end if;
   -- The HTTP preview taken before this correction must be refreshed before save.
   q:=jsonb_set(q,'{quote_fingerprint}',to_jsonb(md5(
     jsonb_build_array(q->>'quote_fingerprint','hourly_ph_regular_v1',regular)::text)));
 end if;
$patch$||anchor);
end
$migration$;

-- PH dates already skip the ordinary time branch. Count the canonical
-- restored regular line in Basic / Hours at the same point it enters gross.
do $migration$
declare
  definition text:=pg_get_functiondef('feedx_integrations.payroll_calculation_with_days(uuid,uuid,jsonb,jsonb,text[])'::regprocedure);
  anchor text:=$anchor$        v_line:=jsonb_set(v_line,'{source,ph_review_id}',coalesce(v_ph#>'{review,id}','null'::jsonb),true);$anchor$;
begin
  if strpos(definition,anchor)=0 then raise exception 'Unexpected Payroll PH aggregation contract'; end if;
  execute replace(definition,anchor,anchor||$patch$
        if v_line->>'code'='regular' and v_line#>>'{source,ph_treatment}'='none' then
          v_regular_minutes:=v_regular_minutes+(v_line->>'minutes')::integer;
        end if;$patch$);
end
$migration$;
