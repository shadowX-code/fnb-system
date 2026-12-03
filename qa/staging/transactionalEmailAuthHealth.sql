-- Run with read access to transactional_mail on FeedX Staging (ujkzdaaadnvcfayuldmh).
-- For a rollout, replace the rolling lower bound below with the exact cutover
-- timestamp, e.g. timestamptz '2026-11-30T18:27:44Z'. All columns count messages.
-- One message can be delayed and later delivered, or delivered and later complained about.
with settings as (
  select
    statement_timestamp() - interval '1 hour' as since,
    statement_timestamp() as checked_at,
    interval '5 minutes' as pending_after
),
submissions as (
  select
    r.brand,
    r.provider_id,
    r.recorded_at,
    coalesce(bool_or(d.event_type = 'email.sent'), false) as sent,
    coalesce(bool_or(d.event_type = 'email.delivered'), false) as delivered,
    coalesce(bool_or(d.event_type = 'email.delivery_delayed'), false) as delayed,
    coalesce(bool_or(d.event_type = 'email.failed'), false) as failed,
    coalesce(bool_or(d.event_type = 'email.bounced'), false) as bounced,
    coalesce(bool_or(d.event_type = 'email.complained'), false) as complained,
    coalesce(bool_or(d.event_type = 'email.suppressed'), false) as suppressed
  from transactional_mail.auth_receipts r
  cross join settings s
  left join transactional_mail.deliveries d on d.provider_id = r.provider_id
  where r.recorded_at >= s.since
  group by r.brand, r.provider_id, r.recorded_at
),
-- A fresh adverse event can arrive for a message accepted before the cutover.
earlier_alerts as (
  select r.brand, count(distinct r.provider_id) as affected
  from transactional_mail.deliveries d
  join transactional_mail.auth_receipts r on r.provider_id = d.provider_id
  cross join settings s
  where r.recorded_at < s.since and d.event_at >= s.since
    and d.event_type in (
      'email.delivery_delayed', 'email.failed', 'email.bounced', 'email.complained', 'email.suppressed'
    )
  group by r.brand
)
select
  s.since, s.checked_at, c.brand,
  count(m.provider_id) as accepted,
  count(*) filter (where m.sent) as sent,
  count(*) filter (where m.delivered) as delivered,
  count(*) filter (where m.delayed) as delayed,
  count(*) filter (where m.failed) as failed,
  count(*) filter (where m.bounced) as bounced,
  count(*) filter (where m.complained) as complained,
  count(*) filter (where m.suppressed) as suppressed,
  count(*) filter (
    where m.recorded_at <= s.checked_at - s.pending_after
      and not (m.delivered or m.failed or m.bounced or m.complained or m.suppressed)
  ) as pending_over_5m,
  coalesce(a.affected, 0) as earlier_submissions_with_new_adverse_events
from transactional_mail.channels c
cross join settings s
left join submissions m on m.brand = c.brand
left join earlier_alerts a on a.brand = c.brand
group by s.since, s.checked_at, s.pending_after, c.brand, a.affected
order by c.brand;
