alter table public.orders
  add column if not exists customer_name_snapshot text,
  alter column customer_id drop not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.orders'::regclass
                 and conname='orders_identity_or_display_name') then
    alter table public.orders add constraint orders_identity_or_display_name
      check (customer_id is not null or
        (payment_method in ('現金','轉帳') and nullif(btrim(customer_name_snapshot),'') is not null));
  end if;
end $$;
