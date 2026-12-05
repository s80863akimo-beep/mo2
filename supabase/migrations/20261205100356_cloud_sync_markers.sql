begin;

-- Do not hold up accounting traffic if any source table is busy during rollout.
set local lock_timeout = '4s';

create schema if not exists momo_sync_private;
revoke all on schema momo_sync_private from public, anon, authenticated, service_role;

-- At most one token per owner and source table; no backfill or business rows.
-- Separate source rows avoid a shared write lock across unrelated ledgers.
create table if not exists public.momo_cloud_sync_markers (
  owner_id uuid not null references auth.users(id) on delete cascade,
  table_name text not null check (table_name in (
    'closeouts', 'crm_profiles', 'customers', 'expenses',
    'inventory', 'orders', 'prepaid_ledger', 'service_configs'
  )),
  revision uuid not null,
  primary key (owner_id, table_name)
);

alter table public.momo_cloud_sync_markers enable row level security;
revoke all on table public.momo_cloud_sync_markers from public, anon, authenticated, service_role;
grant select on table public.momo_cloud_sync_markers to authenticated;
drop policy if exists momo_cloud_sync_markers_owner_select on public.momo_cloud_sync_markers;
create policy momo_cloud_sync_markers_owner_select
  on public.momo_cloud_sync_markers for select to authenticated
  using (owner_id = (select auth.uid()));

create or replace function momo_sync_private.record_cloud_sync_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  affected_owners uuid[];
  actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    select array_agg(distinct owner_id) into affected_owners from momo_sync_new;
  elsif tg_op = 'DELETE' then
    select array_agg(distinct owner_id) into affected_owners from momo_sync_old;
  else
    select array_agg(owner_id) into affected_owners from (
      select owner_id from momo_sync_old
      union
      select owner_id from momo_sync_new
    ) as owners;
  end if;

  insert into public.momo_cloud_sync_markers (owner_id, table_name, revision)
  select u.id, tg_table_name, pg_catalog.gen_random_uuid()
    from pg_catalog.unnest(affected_owners) as o(owner_id)
    join auth.users as u on u.id = o.owner_id
   where actor is null or actor = u.id
   order by u.id
  on conflict (owner_id, table_name)
  do update set revision = excluded.revision;

  return null;
end;
$function$;

-- Only the installed triggers use this helper. It is not a REST function.
revoke all on function momo_sync_private.record_cloud_sync_change() from public, anon, authenticated, service_role;

do $install$
declare
  source_table text;
begin
  foreach source_table in array array[
    'closeouts', 'crm_profiles', 'customers', 'expenses',
    'inventory', 'orders', 'prepaid_ledger', 'service_configs'
  ] loop
    execute format(
      'create or replace trigger momo_mark_cloud_insert after insert on public.%I
       referencing new table as momo_sync_new for each statement
       execute function momo_sync_private.record_cloud_sync_change()', source_table
    );
    execute format(
      'create or replace trigger momo_mark_cloud_update after update on public.%I
       referencing old table as momo_sync_old new table as momo_sync_new for each statement
       execute function momo_sync_private.record_cloud_sync_change()', source_table
    );
    execute format(
      'create or replace trigger momo_mark_cloud_delete after delete on public.%I
       referencing old table as momo_sync_old for each statement
       execute function momo_sync_private.record_cloud_sync_change()', source_table
    );
  end loop;
end;
$install$;

notify pgrst, 'reload schema';
commit;
