create table public.fixed_expense_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  rules jsonb not null check (jsonb_typeof(rules) = 'array' and octet_length(rules::text) <= 262144)
);
alter table public.fixed_expense_settings enable row level security;
revoke all on public.fixed_expense_settings from public, anon, authenticated;
grant select, insert, update (revision, rules) on public.fixed_expense_settings to authenticated;
create policy fixed_expense_owner on public.fixed_expense_settings
  for all to authenticated using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
