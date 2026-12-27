-- Louis 2026-12-27 15:37 UTC: the planner sets the production route per collection (Forecast screen):
-- 'as_make' (AS makes the mattress from raw materials) or 'havas_btp' (Havas sends semi-finished goods,
-- AS assembles). MRP keeps only BOMs of that route; with none, the part gets bom_status
-- 'missing_route_bom' and nothing is planned from a BOM of the other route.
-- No route row = previous behaviour (the selected / only BOM decides).

create table if not exists public.production_route (
  collection text primary key check (btrim(collection) <> ''),
  route text not null check (route in ('as_make', 'havas_btp')),
  updated_by uuid references auth.users(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
-- Optional per-part override (wins over the collection).
create table if not exists public.production_route_item (
  normalized_part_number text primary key,
  route text not null check (route in ('as_make', 'havas_btp')),
  updated_by uuid references auth.users(id) default auth.uid(),
  updated_at timestamptz not null default now()
);
create index if not exists production_route_updated_by_idx on public.production_route (updated_by);
create index if not exists production_route_item_updated_by_idx on public.production_route_item (updated_by);

do $$
declare t text;
begin
  foreach t in array array['production_route', 'production_route_item'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists active_users_read on public.%I', t);
    execute format('create policy active_users_read on public.%I for select to authenticated using ((select app_private.is_active_user()))', t);
    execute format('drop policy if exists supply_roles_write on public.%I', t);
    execute format('create policy supply_roles_write on public.%I for all to authenticated using ((select app_private.has_any_role(array[''admin'', ''supply_admin'', ''planner'']::text[]))) with check ((select app_private.has_any_role(array[''admin'', ''supply_admin'', ''planner'']::text[])))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

create or replace function app_private.touch_route_row()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null then new.updated_by := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists production_route_touch on public.production_route;
create trigger production_route_touch before insert or update on public.production_route
for each row execute function app_private.touch_route_row();
drop trigger if exists production_route_item_touch on public.production_route_item;
create trigger production_route_item_touch before insert or update on public.production_route_item
for each row execute function app_private.touch_route_row();

-- Route required for each part (latest Part import): part override, else its collection's route.
create or replace view public.v_part_production_route
with (security_invoker = true)
as
with lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1)
select r.normalized_part_number,
       min(r.part_number) as part_number,
       nullif(btrim(min(r.payload->>'Collection')), '') as collection,
       coalesce(min(o.route), min(c.route)) as route,
       case when min(o.route) is not null then 'part' when min(c.route) is not null then 'collection' end as route_source
from public.part_master_rows r
left join public.production_route_item o on o.normalized_part_number = r.normalized_part_number
left join public.production_route c on upper(c.collection) = upper(nullif(btrim(r.payload->>'Collection'), ''))
where r.import_id = (select id from lp)
group by r.normalized_part_number;
revoke all on public.v_part_production_route from anon;
grant select on public.v_part_production_route to authenticated, service_role;

-- Route of each BOM (latest BOM import): 'havas_btp' when it holds a Havas semi-finished part
-- (part group in HAVAS bundle_part_groups, code not in bundle_exclude_patterns), else 'as_make'.
create or replace view public.v_bom_route
with (security_invoker = true)
as
with lb as (select id from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1),
hv as (select bundle_part_groups g, coalesce(bundle_exclude_patterns, '{}') x
       from public.suppliers where supplier_code = 'HAVAS'),
outs as (
  select distinct on (b.bom_number, b.revision) b.bom_number, b.revision, b.part_number as output_part_number,
         public.normalize_part_number(b.part_number) as output_n
  from public.bom_import_rows b
  where b.import_id = (select id from lb) and b.item_type = 'Finished Good'
  order by b.bom_number, b.revision, b.configuration_sort_order, b.source_row
),
btp as (
  select distinct b.bom_number, b.revision
  from public.bom_import_rows b
  join public.item_master i on i.normalized_part_number = public.normalize_part_number(b.part_number)
  cross join hv
  where b.import_id = (select id from lb) and b.item_type = 'Raw Good'
    and i.part_group = any(hv.g) and not (i.item_code ilike any (hv.x))
)
select o.bom_number, o.revision, o.output_part_number, o.output_n,
       case when t.bom_number is not null then 'havas_btp' else 'as_make' end as bom_route,
       pr.route as required_route,
       pr.route is null or pr.route = case when t.bom_number is not null then 'havas_btp' else 'as_make' end as route_ok
from outs o
left join btp t on t.bom_number = o.bom_number and t.revision = o.revision
left join public.v_part_production_route pr on pr.normalized_part_number = o.output_n;
revoke all on public.v_bom_route from anon;
grant select on public.v_bom_route to authenticated, service_role;

-- BOM choice used by the sync: only BOMs of the required route count (1 -> auto, several -> the
-- planner's valid pick, a pick of the other route is ignored, 0 -> none).
create or replace function app_private.sync_bom_choice(p_bom_import_id uuid)
returns table (bom_number text, revision text, output_qty numeric, output_uom text, product_id uuid)
language sql
stable
set search_path = pg_catalog, public
as $$
    with outputs as (
      select distinct on (b.bom_number, b.revision)
        b.bom_number, b.revision, b.part_number, b.quantity, b.uom,
        public.normalize_part_number(b.part_number) as out_n
      from public.bom_import_rows b
      where b.import_id = p_bom_import_id and b.item_type = 'Finished Good'
      order by b.bom_number, b.revision, b.configuration_sort_order, b.source_row
    ),
    routed as (
      select o.* from outputs o
      left join public.v_bom_route r on r.bom_number = o.bom_number and r.revision = o.revision
      where coalesce(r.route_ok, true)
    ),
    counted as (
      select o.*, count(*) over (partition by o.out_n) as n_boms
      from routed o
    ),
    valid_sel as (
      select distinct on (c.out_n) c.out_n, c.bom_number, c.revision
      from public.bom_mrp_selections s
      join counted c
        on c.out_n = public.normalize_part_number(s.output_part_number)
       and c.bom_number = s.bom_number and c.revision = s.revision
      order by c.out_n, s.updated_at desc
    )
    select c.bom_number, c.revision, c.quantity as output_qty,
           coalesce(nullif(btrim(c.uom), ''), 'ea') as output_uom, pm.id as product_id
    from counted c
    join public.item_master i on i.normalized_part_number = c.out_n
    join public.product_item_map m on m.item_id = i.id and m.is_primary
    join public.product_master pm on pm.id = m.product_id
    left join valid_sel v on v.out_n = c.out_n
    where (v.out_n is not null and v.bom_number = c.bom_number and v.revision = c.revision)
       or (v.out_n is null and c.n_boms = 1)
$$;
revoke all on function app_private.sync_bom_choice(uuid) from public;
grant execute on function app_private.sync_bom_choice(uuid) to authenticated, service_role;

-- Re-apply the BOM choice (selections + routes) without a full sync; same as sync step 3.
create or replace function public.apply_bom_choices()
returns jsonb
language plpgsql
set search_path = pg_catalog, public
set statement_timeout = '60s'
as $$
declare
  v_bom uuid;
  v_boms integer := 0;
  v_retired integer := 0;
  v_lines integer := 0;
begin
  perform app_private.assert_planner();
  select id into v_bom from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1;
  if v_bom is null then return jsonb_build_object('bom_import_id', null); end if;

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

  -- Lines for chosen BOMs that have none yet (newly approved).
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
                            'bom_lines_added', v_lines);
end;
$$;
revoke all on function public.apply_bom_choices() from public, anon;
grant execute on function public.apply_bom_choices() to authenticated, service_role;

-- Parts needing a pick: several BOMs OF THE REQUIRED ROUTE and no valid pick among them.
create or replace function app_private.bom_needs_selection()
returns table (item_id uuid, part_number text, n_versions bigint)
language sql
stable
set search_path = pg_catalog, public
as $$
  with lb as (select id from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1),
  lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  rb as (select * from public.v_bom_route where route_ok),
  outs as (select output_n n, min(output_part_number) pn, count(*) nv from rb group by 1),
  valid_sel as (
    select distinct rb.output_n n
    from public.bom_mrp_selections s
    join rb on rb.bom_number = s.bom_number and rb.revision = s.revision
           and rb.output_n = public.normalize_part_number(s.output_part_number)
  ),
  fc as (
    select r.normalized_part_number n
    from public.part_master_rows r
    where r.import_id = (select id from lp) and r.forecast_enabled and r.is_active
      and coalesce(r.lifecycle_status, '') <> 'death'
      and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử'
  ),
  semi as (
    select public.normalize_part_number(b.part_number) n
    from public.bom_import_rows b
    join (select o.bom_number, o.revision from rb o join fc on fc.n = o.output_n) ch
      on ch.bom_number = b.bom_number and ch.revision = b.revision
    where b.import_id = (select id from lb) and b.item_type = 'Raw Good'
  ),
  relevant as (select n from fc union select n from semi)
  select i.id, o.pn, o.nv
  from outs o
  join relevant r on r.n = o.n
  left join public.item_master i on i.normalized_part_number = o.n
  where o.nv > 1 and not exists (select 1 from valid_sel v where v.n = o.n)
$$;
revoke all on function app_private.bom_needs_selection() from public, anon;
grant execute on function app_private.bom_needs_selection() to authenticated, service_role;

-- Forecast parts whose required route has no BOM in the latest file.
create or replace function app_private.bom_missing_route()
returns table (item_id uuid, part_number text, collection text, route text, other_route_boms bigint)
language sql
stable
set search_path = pg_catalog, public
as $$
  with lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  fc as (
    select distinct r.normalized_part_number n
    from public.part_master_rows r
    where r.import_id = (select id from lp) and r.forecast_enabled and r.is_active
      and coalesce(r.lifecycle_status, '') <> 'death'
      and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử'
  )
  select i.id, pr.part_number, pr.collection, pr.route,
         (select count(*) from public.v_bom_route b where b.output_n = pr.normalized_part_number)
  from public.v_part_production_route pr
  join fc on fc.n = pr.normalized_part_number
  left join public.item_master i on i.normalized_part_number = pr.normalized_part_number
  where pr.route is not null
    and not exists (select 1 from public.v_bom_route b where b.output_n = pr.normalized_part_number and b.route_ok)
$$;
revoke all on function app_private.bom_missing_route() from public, anon;
grant execute on function app_private.bom_missing_route() to authenticated, service_role;

-- Havas BTP BOMs of forecast mattresses and whether they hold a Cover and a Foam Box.
create or replace function app_private.bom_btp_parts()
returns table (bom_number text, revision text, output_part_number text, output_n text, has_cover boolean, has_foam_box boolean)
language sql
stable
set search_path = pg_catalog, public
as $$
  with lb as (select id from public.bom_imports where import_status = 'complete' order by imported_at desc limit 1),
  lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  hv as (select coalesce(bundle_exclude_patterns, '{}') x from public.suppliers where supplier_code = 'HAVAS'),
  fc as (
    select distinct r.normalized_part_number n
    from public.part_master_rows r
    where r.import_id = (select id from lp) and r.forecast_enabled and r.is_active and r.part_group = 'Mattresses'
      and coalesce(r.lifecycle_status, '') <> 'death'
      and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử'
  )
  select v.bom_number, v.revision, v.output_part_number, v.output_n,
         bool_or(i.part_group = 'Mattress Cover' and not (i.item_code ilike any (coalesce((select x from hv), '{}'::text[])))),
         bool_or(i.part_group = 'Foam Box')
  from public.v_bom_route v
  join fc on fc.n = v.output_n
  join public.bom_import_rows b
    on b.import_id = (select id from lb) and b.bom_number = v.bom_number and b.revision = v.revision
   and b.item_type = 'Raw Good'
  join public.item_master i on i.normalized_part_number = public.normalize_part_number(b.part_number)
  where v.bom_route = 'havas_btp' and v.route_ok
  group by v.bom_number, v.revision, v.output_part_number, v.output_n
$$;
revoke all on function app_private.bom_btp_parts() from public, anon;
grant execute on function app_private.bom_btp_parts() to authenticated, service_role;

-- mrp_forecast_demand + production_route; 'missing_route_bom' on the FG row and its dependent rows
-- are dropped (no material of the other route is bought).
drop function if exists public.mrp_forecast_demand(uuid);
create function public.mrp_forecast_demand(p_forecast_version_id uuid)
returns table (item_id uuid, item_code text, month text, qty numeric, demand_type text, is_make boolean,
               bom_status text, bom_versions integer, production_route text)
language sql
stable
set search_path = pg_catalog, public
as $$
  with dead as (select item_id from app_private.death_item_ids()),
  routes as (select pr.normalized_part_number n, pr.route from public.v_part_production_route pr where pr.route is not null),
  rb as (select output_n n, count(*) filter (where route_ok)::integer nv_route from public.v_bom_route group by 1),
  miss as (
    select i.id from public.item_master i join routes r on r.n = i.normalized_part_number
    left join rb on rb.n = r.n where coalesce(rb.nv_route, 0) = 0
  ),
  f0 as (
    select fl.product_id, coalesce(fl.item_id, m.item_id) as item_id, fl.demand_month, fl.final_qty
    from public.forecast_line fl
    left join public.product_item_map m on m.product_id = fl.product_id and m.is_primary
    where fl.version_id = p_forecast_version_id
  ),
  f as (select * from f0 where f0.item_id is null or f0.item_id not in (select item_id from dead)),
  d as (
    select f.item_id, f.demand_month, f.final_qty as qty, 'independent'::text as demand_type
    from f where f.item_id is not null
    union all
    select e.component_item_id, f.demand_month, f.final_qty * e.qty_per_root, 'dependent'
    from f
    join public.product_item_map m on m.item_id = f.item_id and m.is_primary
    join public.v_bom_explosion e on e.root_product_id = coalesce(f.product_id, m.product_id)
    where f.item_id not in (select id from miss)
  ),
  g as (
    select i.id, i.item_code, d.demand_month, sum(d.qty)::numeric(18,4) qty, d.demand_type, i.is_make
    from d join public.item_master i on i.id = d.item_id
    group by i.id, i.item_code, d.demand_month, d.demand_type, i.is_make
  ),
  ids as (select distinct g.id, g.is_make from g),
  lp as (select id from public.part_master_imports where import_status = 'complete' order by imported_at desc limit 1),
  outs as (select output_n n, count(*)::integer nv, count(*) filter (where route_ok)::integer nv_route
           from public.v_bom_route group by 1),
  fc as (
    select r.normalized_part_number n from public.part_master_rows r
    where r.import_id = (select id from lp) and r.forecast_enabled and r.is_active
      and coalesce(r.lifecycle_status, '') <> 'death'
      and coalesce(r.payload->>'Trạng thái sản phẩm', '') <> 'Khai tử'
  ),
  has_bom as (
    select distinct m.item_id from public.product_item_map m
    join public.bom_header h on h.product_id = m.product_id and h.status = 'approved'
    where m.is_primary
  ),
  st as (
    select x.id,
           case when x.id in (select id from miss) then 'missing_route_bom'
                when hb.item_id is not null then 'ok'
                when coalesce(o.nv_route, 0) > 1 then 'needs_selection'
                when coalesce(x.is_make, false) then 'missing'
                when exists (select 1 from fc where fc.n = i.normalized_part_number)
                 and not exists (select 1 from public.supplier_item_policy p where p.item_id = x.id) then 'missing'
                else null end as bom_status,
           coalesce(o.nv, 0) as bom_versions,
           r.route as production_route
    from ids x
    join public.item_master i on i.id = x.id
    left join has_bom hb on hb.item_id = x.id
    left join outs o on o.n = i.normalized_part_number
    left join routes r on r.n = i.normalized_part_number
  )
  select g.id, g.item_code, to_char(g.demand_month, 'YYYY-MM'), g.qty, g.demand_type, g.is_make,
         st.bom_status, st.bom_versions, st.production_route
  from g join st on st.id = g.id
$$;
revoke all on function public.mrp_forecast_demand(uuid) from public, anon;
grant execute on function public.mrp_forecast_demand(uuid) to authenticated, service_role;

create or replace view public.v_mrp_data_issues
with (security_invoker = true)
as
select 'item_without_supplier_policy'::text as issue_type, i.id as entity_id, i.item_code as entity_code,
       'Mã hàng mua ngoài chưa có chính sách NCC (leadtime/MOQ)'::text as message
from public.item_master i
where i.planning_enabled and i.is_buy and i.is_active
  and not exists (
    select 1 from public.supplier_item_policy p
    where p.item_id = i.id and p.active_from <= current_date
      and (p.active_to is null or p.active_to >= current_date))
union all
select 'item_multiple_preferred', p.item_id, max(i.item_code),
       'Mã hàng có nhiều hơn 1 NCC ưu tiên'
from public.supplier_item_policy p join public.item_master i on i.id = p.item_id
where p.is_preferred group by p.item_id having count(*) > 1
union all
select 'supplier_without_lead_time', s.id, s.supplier_code,
       'NCC chưa khai báo leadtime'
from public.suppliers s
where s.is_active and s.lead_time_days = 0
union all
select 'product_without_item_map', p.id, p.product_code,
       'Sản phẩm có forecast nhưng chưa map sang mã hàng'
from public.product_master p
where p.is_active
  and exists (select 1 from public.forecast_line f where f.product_id = p.id)
  and not exists (select 1 from public.product_item_map m where m.product_id = p.id and m.is_primary)
union all
select 'open_po_without_eta', null::uuid, o.po_number || ' / ' || o.item_code,
       'PO đang mở chưa có ngày về kho (ETA), MRP sẽ bỏ qua dòng này'
from public.v_mrp_open_purchases o
where o.eta_date is null
union all
select 'bom_needs_selection', b.item_id, b.part_number,
       'Mã có ' || b.n_versions || ' phiên bản BOM nhưng chưa chọn phiên bản cho MRP: MRP không tính vật tư cho mã này'
from app_private.bom_needs_selection() b
union all
select 'bundle_without_pcs_per_bale', i.id, bc.supplier_code || ' / ' || bc.root_item_code,
       'Nệm đặt theo bundle chưa khai báo số bộ/kiện'
from (select distinct supplier_code, root_item_code from public.v_mrp_bundle_components) bc
join public.item_master i on i.item_code = bc.root_item_code
join public.suppliers s on s.supplier_code = bc.supplier_code
where not exists (select 1 from public.bundle_item_policy bp
                  where bp.supplier_id = s.id and bp.item_id = i.id and bp.pcs_per_bale > 0)
union all
select 'bundle_without_bale_width', i.id, bc.supplier_code || ' / ' || bc.root_item_code,
       'Nệm đặt theo bundle chưa có quy tắc chiều rộng kiện cho size này'
from (select distinct supplier_code, root_item_code from public.v_mrp_bundle_components) bc
join public.item_master i on i.item_code = bc.root_item_code
where upper(btrim(regexp_replace(bc.root_item_code, '^.*-', '')))
      not in ('TWIN', 'TWIN XL', 'TXL', 'FULL', 'FULL XL', 'FXL', 'QUEEN', 'KING')
union all
select 'item_multiple_suppliers_no_preferred', i.id, i.item_code,
       'Mã hàng có ' || x.n || ' NCC nhưng chưa chọn NCC ưu tiên: MRP không biết đặt NCC nào'
from (select p.item_id, count(*) n from public.supplier_item_policy p
      where p.active_from <= current_date and (p.active_to is null or p.active_to >= current_date)
      group by p.item_id having count(*) > 1 and not bool_or(p.is_preferred)) x
join public.item_master i on i.id = x.item_id
union all
select 'open_po_item_not_found', null::uuid, r.po_number || ' / ' || (r.payload->>'partNumber'),
       'Dòng PO đang mở có mã hàng không có trong danh mục mã hàng: MRP bỏ qua dòng này'
from public.purchase_order_rows r
where r.import_id = (select id from public.purchase_order_imports where import_status = 'complete'
                     order by imported_at desc limit 1)
  and r.source_status_id in (10, 20, 40)
  and coalesce(nullif(r.payload->>'poItemTypeId', '')::integer, 10) in (10, 11, 30)
  and coalesce(nullif(r.payload->>'remainingQuantity', '')::numeric, 0) > 0
  and r.payload->>'partNumber' !~* 'freight'
  and not exists (select 1 from public.item_master i
                  where i.normalized_part_number = public.normalize_part_number(r.payload->>'partNumber'))
union all
select 'bom_missing_route', m.item_id, m.part_number,
       case when m.route = 'havas_btp'
            then coalesce('Collection ' || m.collection || ' ', 'Mã này ') || 'chọn đặt BTP từ Havas nhưng chưa có BOM đặt BTP từ HV: cần bổ sung BOM đặt BTP từ HV'
            else coalesce('Collection ' || m.collection || ' ', 'Mã này ') || 'chọn AS tự sản xuất nhưng chưa có BOM sản xuất tại AS: cần bổ sung BOM AS' end
from app_private.bom_missing_route() m
union all
select 'bom_btp_incomplete', i.id, b.output_part_number || ' / ' || b.bom_number || ' ' || b.revision,
       'BOM BTP thiếu ' || concat_ws(' và ', case when not b.has_cover then 'Cover' end, case when not b.has_foam_box then 'Foam Box' end)
       || ' (kiểm tra lại, MRP vẫn tính theo BOM này)'
from app_private.bom_btp_parts() b
left join public.item_master i on i.normalized_part_number = b.output_n
where not (b.has_cover and b.has_foam_box);
revoke all on public.v_mrp_data_issues from anon;
grant select on public.v_mrp_data_issues to authenticated, service_role;
