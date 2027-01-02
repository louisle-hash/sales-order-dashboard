-- QA U220/U221 on mrp_sales_monthly (20261229170000).
-- U221: a failed summary refresh must never fail a sales import -> trigger catches errors.
-- U220: items added to item_master after the sales import must still get their sales ->
--       ensure_mrp_sales_monthly() refreshes the latest import's summary when it is missing or older
--       than the newest item_master row; apply_bom_choices() (called at the start of every MRP run,
--       60 s timeout) calls it.
alter table public.mrp_sales_monthly add column if not exists refreshed_at timestamptz not null default now();

create or replace function app_private.sales_import_refresh_mrp_summary()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.import_status = 'complete' and old.import_status is distinct from 'complete' then
    begin
      perform app_private.refresh_mrp_sales_monthly(new.id);
    exception when others or query_canceled then
      raise warning 'mrp_sales_monthly refresh skipped for import %: %', new.id, sqlerrm;
    end;
  end if;
  return null;
end;
$$;
revoke all on function app_private.sales_import_refresh_mrp_summary() from public, anon, authenticated;

create or replace function app_private.ensure_mrp_sales_monthly()
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_imp uuid;
  v_at timestamptz;
begin
  if not app_private.is_active_user() and coalesce(auth.role(), '') <> 'service_role' then
    return false;
  end if;
  select id into v_imp from public.dashboard_imports where import_status = 'complete'
  order by imported_at desc limit 1;
  if v_imp is null then return false; end if;
  select min(refreshed_at) into v_at from public.mrp_sales_monthly where import_id = v_imp;
  if v_at is not null and v_at >= (select max(created_at) from public.item_master) then
    return false;
  end if;
  perform app_private.refresh_mrp_sales_monthly(v_imp);
  return true;
end;
$$;
revoke all on function app_private.ensure_mrp_sales_monthly() from public, anon;
grant execute on function app_private.ensure_mrp_sales_monthly() to authenticated, service_role;

create or replace function public.apply_bom_choices()
 returns jsonb
 language plpgsql
 set search_path to 'pg_catalog', 'public'
 set statement_timeout to '60s'
as $function$
declare
  v_bom uuid;
  v_boms integer := 0;
  v_retired integer := 0;
  v_lines integer := 0;
  v_sales boolean := false;
begin
  perform app_private.assert_planner();
  begin
    v_sales := app_private.ensure_mrp_sales_monthly();
  exception when others then
    raise warning 'ensure_mrp_sales_monthly failed: %', sqlerrm;
  end;
  select id into v_bom from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1;
  if v_bom is null then return jsonb_build_object('bom_import_id', null, 'sales_summary_refreshed', v_sales); end if;

  create temporary table if not exists bom_choice_now on commit drop as
    select * from app_private.sync_bom_choice(v_bom) limit 0;
  truncate bom_choice_now;
  insert into bom_choice_now select * from app_private.sync_bom_choice(v_bom);

  insert into public.bom_header as h (
    product_id, bom_code, revision, output_qty, output_uom, status, effective_from, approved_at
  )
  select product_id, bom_number, revision, output_qty, output_uom, 'approved', date '2000-01-01', now()
  from bom_choice_now
  on conflict (bom_code, revision) do update
  set product_id = excluded.product_id, output_qty = excluded.output_qty, output_uom = excluded.output_uom,
      status = 'approved', effective_to = null
  where h.status is distinct from 'approved' or h.product_id is distinct from excluded.product_id
     or h.output_qty is distinct from excluded.output_qty;
  get diagnostics v_boms = row_count;

  update public.bom_header h
  set status = 'obsolete'
  where h.status = 'approved'
    and exists (select 1 from public.bom_import_rows b where b.bom_number = h.bom_code)
    and not exists (select 1 from bom_choice_now s where s.bom_number = h.bom_code and s.revision = h.revision);
  get diagnostics v_retired = row_count;

  insert into public.bom_line (bom_id, component_item_id, qty_per, component_uom, line_no)
  select h.id, i.id, sum(b.quantity), coalesce(max(nullif(btrim(b.uom), '')), i.base_uom),
         row_number() over (partition by h.id order by min(b.configuration_sort_order), min(b.source_row))
  from bom_choice_now s
  join public.bom_header h on h.bom_code = s.bom_number and h.revision = s.revision
  join public.bom_import_rows b
    on b.import_id = v_bom and b.bom_number = s.bom_number and b.revision = s.revision and b.item_type = 'Raw Good'
  join public.item_master i on i.normalized_part_number = public.normalize_part_number(b.part_number)
  where not exists (select 1 from public.bom_line l where l.bom_id = h.id)
  group by h.id, i.id, i.base_uom;
  get diagnostics v_lines = row_count;

  truncate bom_choice_now;
  return jsonb_build_object('bom_import_id', v_bom, 'boms_approved', v_boms, 'boms_retired', v_retired,
                            'bom_lines_added', v_lines, 'sales_summary_refreshed', v_sales);
end;
$function$;
