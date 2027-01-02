-- Repo parity with production (audit U12). 202607200002 created dashboard_shared_config
-- without updated_by, so the next migration's `create table if not exists` skipped it and
-- later statements failed on a rebuilt database. Production already has the column + FK;
-- idempotent no-op there.

alter table public.dashboard_shared_config
  add column if not exists updated_by uuid;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.dashboard_shared_config'::regclass and contype = 'f'
      and pg_get_constraintdef(oid) = 'FOREIGN KEY (updated_by) REFERENCES auth.users(id)'
  ) then
    alter table public.dashboard_shared_config
      add constraint dashboard_shared_config_updated_by_fkey
      foreign key (updated_by) references auth.users(id);
  end if;
end
$$;

