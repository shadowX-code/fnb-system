-- Match the namespace owner and access used by Finance Accounting Evidence.
create schema if not exists finance_private authorization postgres;
revoke all on schema finance_private from public, anon, authenticated;
