-- Runs the Shopify sync every 10 minutes. Replace the two values in CAPITALS, then run once in the SQL Editor.
create extension if not exists pg_cron; create extension if not exists pg_net;
select vault.create_secret('https://YOUR-PROJECT.supabase.co', 'dt_url');
select vault.create_secret('YOUR-CRON-KEY', 'dt_cron_key');
select cron.schedule('shopify-sync', '*/10 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'dt_url') || '/functions/v1/shopify-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select decrypted_secret from vault.decrypted_secrets where name = 'dt_cron_key')),
    body := '{}'::jsonb, timeout_milliseconds := 5000);
$$);
