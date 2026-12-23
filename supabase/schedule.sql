-- Runs the Shopify sync every 10 minutes. Paste into the SQL Editor and run it. Running it again is harmless.
-- To stop it: select cron.unschedule('shopify-sync');
create extension if not exists pg_cron; create extension if not exists pg_net;

-- The database makes the timer's private key itself and keeps it encrypted, so nobody has to see or copy it.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'dt_cron_key') then
    perform vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'dt_cron_key');
  end if;
end $$;

-- Lets the sync check that key. Only the sync itself may ask.
create or replace function public.cron_ok(k text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'dt_cron_key' and decrypted_secret = k);
$$;
revoke all on function public.cron_ok(text) from public, anon, authenticated;
grant execute on function public.cron_ok(text) to service_role;

select cron.schedule('shopify-sync', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://lmqtzvtofvcigsrhrydc.supabase.co/functions/v1/shopify-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'dt_cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000);
$$);
