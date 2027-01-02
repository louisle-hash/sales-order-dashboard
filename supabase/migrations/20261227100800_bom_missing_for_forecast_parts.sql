-- U82: a Forecast-on part (active, not Khai tử, latest Part import) with no BOM in the file
-- is a finished good we make, so bom_status = 'missing' even though the sync marks it
-- is_make = false (is_make comes from the BOM file). Exception: the item has a supplier
-- policy (bought complete) -> null. The engine must flag 'missing' regardless of is_make.
create or replace function app_private.item_bom_status(p_item_id uuid, out bom_status text, out bom_versions integer)
language sql
stable
set search_path = pg_catalog, public
as $$
  select case
           when exists (select 1 from public.product_item_map m
                        join public.bom_header h on h.product_id = m.product_id and h.status = 'approved'
                        where m.item_id = p_item_id and m.is_primary) then 'ok'
           when v.nv > 1 then 'needs_selection'
           when coalesce((select i.is_make from public.item_master i where i.id = p_item_id), false) then 'missing'
           when exists (
                  select 1 from public.item_master i
                  join public.part_master_rows r
                    on r.normalized_part_number = i.normalized_part_number
                   and r.import_id = (select id from public.part_master_imports where import_status = 'complete'
                                      order by imported_at desc limit 1)
                  where i.id = p_item_id and r.forecast_enabled and r.is_active
                    and coalesce(r.lifecycle_status, '') <> 'death'
                    and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử')
                and not exists (select 1 from public.supplier_item_policy p where p.item_id = p_item_id)
             then 'missing'
           else null end,
         v.nv::integer
  from (select count(distinct (b.bom_number, b.revision)) nv
        from public.item_master i
        join public.bom_import_rows b
          on b.import_id = (select id from public.bom_imports where import_status = 'complete'
                            order by imported_at desc limit 1)
         and b.item_type = 'Finished Good'
         and public.normalize_part_number(b.part_number) = i.normalized_part_number
        where i.id = p_item_id) v
$$;
revoke all on function app_private.item_bom_status(uuid) from public, anon;
grant execute on function app_private.item_bom_status(uuid) to authenticated, service_role;
