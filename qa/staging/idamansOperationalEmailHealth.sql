-- Read-only. No message bodies, e-mail addresses or tracking grants.
select c.brand,c.capture_enabled,c.capture_until,c.legal_entity_id is not null as sender_entity_configured,
  (select exists(select from vault.secrets where name='feedx_staging_transactional_email_worker')) as scheduler_credential_present
from transactional_mail.channels c where c.brand='idamans';

select q.topic,case when q.guest_order_id is not null then 'buyer'
  when q.delivery_order_id is not null then 'recipient' else 'agent' end as audience,
  coalesce(e.event_type,q.outcome,'pending') as delivery_state,q.diagnostic,count(*)
from transactional_mail.outbox q
left join lateral (select event_type from transactional_mail.deliveries where provider_id=q.provider_id
  order by event_at desc,event_id desc limit 1) e on true
where q.brand='idamans' and q.created_at>=now()-interval '7 days'
group by 1,2,3,4 order by 1,2,3,4;
