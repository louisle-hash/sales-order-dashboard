-- Louis rule 2026-12-27: a Khai tử (death) part is never forecast.
-- Guard every writer (imports, merge trigger, Master Data edits): when the row is death,
-- forecast_enabled = false and payload Forecast = ''. Runs as the caller (only edits NEW).
create or replace function app_private.part_death_no_forecast()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.lifecycle_status = 'death' or coalesce(new.payload->>'Trạng thái sản phẩm', '') = 'Khai tử' then
    new.forecast_enabled := false;
    new.payload := coalesce(new.payload, '{}'::jsonb) || jsonb_build_object('Forecast', '');
  end if;
  return new;
end;
$$;
revoke all on function app_private.part_death_no_forecast() from public, anon;
grant execute on function app_private.part_death_no_forecast() to authenticated;

drop trigger if exists part_row_death_no_forecast on public.part_master_rows;
create trigger part_row_death_no_forecast
  before insert or update on public.part_master_rows
  for each row execute function app_private.part_death_no_forecast();
