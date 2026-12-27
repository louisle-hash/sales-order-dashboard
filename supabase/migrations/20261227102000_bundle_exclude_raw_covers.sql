-- Agent 3 / Louis option A (15:04, 15:32 UTC): "Mattress Cover" also holds raw materials of the
-- made-at-AS route (BOTTOM FABRIC-*, FR COVER*). They are not Havas semi-finished goods: keep them out of
-- the Havas bundle and out of the group-default supplier; they fall through to the latest-PO rule.
alter table public.suppliers add column if not exists bundle_exclude_patterns text[];
comment on column public.suppliers.bundle_exclude_patterns is
  'order_mode bundle: item_code ILIKE patterns never bundled even if their part group is.';
alter table public.part_group_default_supplier add column if not exists exclude_patterns text[];
update public.suppliers set bundle_exclude_patterns = array['BOTTOM FABRIC%', 'FR COVER%'] where supplier_code = 'HAVAS';
update public.part_group_default_supplier set exclude_patterns = array['BOTTOM FABRIC%', 'FR COVER%']
where part_group = 'Mattress Cover';

create or replace view public.v_mrp_bundle_components
with (security_invoker = true)
as
select s.supplier_code,
       ri.item_code as root_item_code,
       ri.item_name as root_description,
       ci.item_code as component_item_code,
       sum(e.qty_per_root)::numeric(24,10) as qty_per_root
from public.v_bom_explosion e
join public.item_master ri on ri.id = e.root_item_id
join public.item_master ci on ci.id = e.component_item_id
join public.supplier_item_policy p
  on p.item_id = e.component_item_id and p.is_preferred
 and p.active_from <= current_date and (p.active_to is null or p.active_to >= current_date)
join public.suppliers s on s.id = p.supplier_id and s.is_active and s.order_mode = 'bundle'
where (s.bundle_part_groups is null or ci.part_group = any(s.bundle_part_groups))
  and not (ci.item_code ilike any (coalesce(s.bundle_exclude_patterns, '{}')))
group by s.supplier_code, ri.item_code, ri.item_name, ci.item_code;

create or replace function app_private.apply_po_supplier_rules()
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_prices integer := 0;
  v_preferred integer := 0;
  v_added integer := 0;
begin
  -- Parts of a mapped group with no policy at all: add one for the group's default supplier.
  insert into public.supplier_item_policy (supplier_id, item_id, unit_cost, moq_qty, lead_time_days, is_preferred)
  select d.supplier_id, i.id, null, 0, 0, true
  from public.item_master i
  join public.part_group_default_supplier d on d.part_group = i.part_group
  where i.is_active
    and not (i.item_code ilike any (coalesce(d.exclude_patterns, '{}')))
    and not exists (select 1 from public.supplier_item_policy q where q.item_id = i.id)
  on conflict (supplier_id, item_id) do nothing;
  get diagnostics v_added = row_count;

  create temporary table if not exists po_rule_latest (
    supplier_id uuid, item_id uuid, unit_price numeric, due date, imported_at timestamptz, source_row integer
  ) on commit drop;
  truncate po_rule_latest;
  insert into po_rule_latest
  select sup.id, i.id, nullif(r.payload->>'unitPrice', '')::numeric,
         coalesce(public.try_parse_date(r.payload->>'itemScheduledDate'), r.scheduled_date),
         imp.imported_at, r.source_row
  from public.purchase_order_rows r
  join public.purchase_order_imports imp on imp.id = r.import_id and imp.import_status = 'complete'
  join public.item_master i on i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber')
  join public.suppliers sup
    on public.normalize_part_number(sup.source_vendor_name) = public.normalize_part_number(r.payload->>'vendorName')
  where r.source_status_id <> 80;

  update public.supplier_item_policy p
  set unit_cost = x.unit_price
  from (select distinct on (supplier_id, item_id) supplier_id, item_id, unit_price
        from po_rule_latest where unit_price > 0
        order by supplier_id, item_id, due desc nulls last, imported_at desc, source_row desc) x
  where p.supplier_id = x.supplier_id and p.item_id = x.item_id
    and p.updated_by is null
    and p.unit_cost is distinct from x.unit_price;
  get diagnostics v_prices = row_count;

  -- Multi-supplier parts nobody edited: group default (if it has a policy row), else latest PO.
  update public.supplier_item_policy p
  set is_preferred = (p.supplier_id = t.supplier_id)
  from (
    select i.id as item_id,
           coalesce(
             (select d.supplier_id from public.part_group_default_supplier d
              where d.part_group = i.part_group
                and not (i.item_code ilike any (coalesce(d.exclude_patterns, '{}')))
                and exists (select 1 from public.supplier_item_policy q where q.item_id = i.id and q.supplier_id = d.supplier_id)),
             (select l.supplier_id from po_rule_latest l
              where l.item_id = i.id
                and exists (select 1 from public.supplier_item_policy q where q.item_id = i.id and q.supplier_id = l.supplier_id)
              order by l.due desc nulls last, l.imported_at desc, l.source_row desc limit 1)
           ) as supplier_id
    from public.item_master i
    where (select count(*) from public.supplier_item_policy q where q.item_id = i.id) > 1
      and not exists (select 1 from public.supplier_item_policy q where q.item_id = i.id and q.updated_by is not null)
  ) t
  where p.item_id = t.item_id
    and t.supplier_id is not null
    and p.is_preferred is distinct from (p.supplier_id = t.supplier_id);
  get diagnostics v_preferred = row_count;

  truncate po_rule_latest;
  return jsonb_build_object('group_default_policies_added', v_added, 'prices_updated', v_prices,
                            'preferred_rows_changed', v_preferred);
end;
$$;
revoke all on function app_private.apply_po_supplier_rules() from public, anon;
grant execute on function app_private.apply_po_supplier_rules() to authenticated, service_role;


-- Undo the group-default step for the excluded parts (production backup taken 2026-12-27 before 101600).
do $$
begin
  if to_regclass('app_private.supplier_item_policy_backup_20261227') is not null then
    delete from public.supplier_item_policy p
    using public.item_master i
    where i.id = p.item_id and p.updated_by is null
      and (i.item_code ilike 'BOTTOM FABRIC%' or i.item_code ilike 'FR COVER%')
      and not exists (select 1 from app_private.supplier_item_policy_backup_20261227 b where b.id = p.id);
    update public.supplier_item_policy p
    set is_preferred = b.is_preferred
    from app_private.supplier_item_policy_backup_20261227 b, public.item_master i
    where b.id = p.id and i.id = p.item_id and p.updated_by is null
      and (i.item_code ilike 'BOTTOM FABRIC%' or i.item_code ilike 'FR COVER%')
      and p.is_preferred is distinct from b.is_preferred;
  end if;
end $$;
select app_private.apply_po_supplier_rules();
