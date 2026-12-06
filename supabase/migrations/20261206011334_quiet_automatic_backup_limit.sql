-- New automatic backups only. Manual, protective and legacy backups remain intact.
do $$
begin
  perform set_config('lock_timeout', '5s', true);
  create unique index if not exists momo_one_automatic_backup_per_day
    on public.data_backups (owner_id, backup_date)
    where (integrity ->> 'backup_kind') = 'automatic-daily-v1';
end;
$$;
