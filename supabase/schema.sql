-- Distortion TCG Inventory: run this once in Supabase (SQL Editor). Safe to run again.
-- 1) Put every teammate's email here, in lowercase. Only these people can see or change anything.
create table if not exists public.members (email text primary key check (email = lower(email)));
insert into public.members (email) values
  ('owner@example.com'),
  ('manager@example.com')
on conflict do nothing;

create or replace function public.is_member() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.members where email = lower(auth.jwt() ->> 'email')) $$;
revoke all on function public.is_member() from public; grant execute on function public.is_member() to authenticated, service_role;

-- Every item, purchase, sale and so on is one row.
create table if not exists public.records (
  col text not null check (col in ('products','purchases','sales','adjusts','supplies','settings')),
  id text not null, doc jsonb not null default '{}', deleted boolean not null default false,
  updated_at timestamptz not null default now(), primary key (col, id));
create index if not exists records_updated on public.records (updated_at, col, id);
create or replace function public.touch_record() returns trigger language plpgsql set search_path = '' as $$ begin new.updated_at := clock_timestamp(); return new; end $$;
drop trigger if exists touch on public.records; create trigger touch before insert or update on public.records for each row execute function public.touch_record();

-- Shopify bookkeeping. Only the sync function can touch these; the team can read the status line.
create table if not exists public.shopify_links (product_id text primary key, variant_id text not null unique, inventory_item_id text not null, pushed integer not null default 0, seq integer not null default 0, pending integer, cost numeric, gone boolean not null default false);
create table if not exists public.shopify_state (id integer primary key default 1 check (id = 1), started_at timestamptz, orders_at timestamptz, lock_until timestamptz);
insert into public.shopify_state (id) values (1) on conflict do nothing;
create table if not exists public.shopify_status (id integer primary key default 1 check (id = 1), last_ok timestamptz, last_error text, linked integer);
insert into public.shopify_status (id) values (1) on conflict do nothing;

alter table public.members enable row level security; alter table public.records enable row level security;
alter table public.shopify_links enable row level security; alter table public.shopify_state enable row level security; alter table public.shopify_status enable row level security;
revoke all on public.members, public.records, public.shopify_links, public.shopify_state, public.shopify_status from anon, authenticated;
grant select, insert, update on public.records to authenticated; grant select on public.shopify_status to authenticated;
grant select, insert, update, delete on public.members, public.records, public.shopify_links, public.shopify_state, public.shopify_status to service_role;
drop policy if exists team_read on public.records; create policy team_read on public.records for select to authenticated using ((select public.is_member()));
drop policy if exists team_add on public.records; create policy team_add on public.records for insert to authenticated with check ((select public.is_member()));
drop policy if exists team_edit on public.records; create policy team_edit on public.records for update to authenticated using ((select public.is_member())) with check ((select public.is_member()));
drop policy if exists team_status on public.shopify_status; create policy team_status on public.shopify_status for select to authenticated using ((select public.is_member()));

-- Changes show up on everyone's screen as they happen.
do $$ begin alter publication supabase_realtime add table public.records; exception when duplicate_object then null; end $$;

-- Private storage for photos and invoices.
insert into storage.buckets (id, name, public) values ('media', 'media', false) on conflict (id) do nothing;
drop policy if exists team_media_read on storage.objects; create policy team_media_read on storage.objects for select to authenticated using (bucket_id = 'media' and (select public.is_member()));
drop policy if exists team_media_add on storage.objects; create policy team_media_add on storage.objects for insert to authenticated with check (bucket_id = 'media' and (select public.is_member()));
drop policy if exists team_media_edit on storage.objects; create policy team_media_edit on storage.objects for update to authenticated using (bucket_id = 'media' and (select public.is_member())) with check (bucket_id = 'media' and (select public.is_member()));
