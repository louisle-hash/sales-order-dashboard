-- Louis 2026-12-27 15:27 UTC (agreed Agent 3's supplier order): each part takes
--   1. the supplier a person chose for it (updated_by set on any of its policy rows),
--   2. else the default supplier of its part group (this table; HAVAS for its semi-finished goods),
--   3. else the supplier of its latest PO line (101600).
-- A part with no supplier policy at all gets a policy row for its group's default supplier.
-- A part with a single supplier keeps it (single-supplier rule in the sync).
create table if not exists public.part_group_default_supplier (
  part_group text primary key,
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  note text,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create index if not exists part_group_default_supplier_supplier_idx on public.part_group_default_supplier (supplier_id);
create index if not exists part_group_default_supplier_updated_by_idx on public.part_group_default_supplier (updated_by);
alter table public.part_group_default_supplier enable row level security;
drop policy if exists active_users_read on public.part_group_default_supplier;
create policy active_users_read on public.part_group_default_supplier for select to authenticated
  using ((select app_private.is_active_user()));
drop policy if exists supply_roles_write on public.part_group_default_supplier;
create policy supply_roles_write on public.part_group_default_supplier for all to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[]))) with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner']::text[])));
revoke all on public.part_group_default_supplier from anon;
grant select, insert, update, delete on public.part_group_default_supplier to authenticated;

insert into public.part_group_default_supplier (part_group, supplier_id, note)
select g, s.id, 'Havas semi-finished (Louis 2026-12-27)'
from unnest(array['Mattress Cover', 'Foam Box', 'Foundation Cover']) g
cross join public.suppliers s where s.supplier_code = 'HAVAS'
on conflict (part_group) do nothing;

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

select app_private.apply_po_supplier_rules();
