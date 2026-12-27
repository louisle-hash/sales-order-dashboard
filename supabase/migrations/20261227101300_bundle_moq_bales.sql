-- Havas bundle plan (Louis 2026-12-27 10:54 / 10:56 UTC): MOQ per mattress and container
-- estimate by bales. Per-mattress values in bundle_item_policy; supplier defaults on suppliers.

create table if not exists public.bundle_item_policy (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  item_id uuid not null references public.item_master(id) on delete cascade,
  moq_qty numeric(18,4) check (moq_qty is null or moq_qty >= 0),
  pcs_per_bale numeric(18,4) check (pcs_per_bale is null or pcs_per_bale > 0),
  updated_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (supplier_id, item_id)
);
create index if not exists bundle_item_policy_item_idx on public.bundle_item_policy (item_id);
create index if not exists bundle_item_policy_updated_by_idx on public.bundle_item_policy (updated_by);

alter table public.bundle_item_policy enable row level security;
drop policy if exists active_users_read on public.bundle_item_policy;
create policy active_users_read on public.bundle_item_policy for select to authenticated
  using ((select app_private.is_active_user()));
drop policy if exists supply_roles_insert on public.bundle_item_policy;
create policy supply_roles_insert on public.bundle_item_policy for insert to authenticated
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
drop policy if exists supply_roles_update on public.bundle_item_policy;
create policy supply_roles_update on public.bundle_item_policy for update to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])))
  with check ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
drop policy if exists supply_roles_delete on public.bundle_item_policy;
create policy supply_roles_delete on public.bundle_item_policy for delete to authenticated
  using ((select app_private.has_any_role(array['admin', 'supply_admin', 'planner'])));
revoke all on public.bundle_item_policy from anon;
grant select, insert, update, delete on public.bundle_item_policy to authenticated;
grant all on public.bundle_item_policy to service_role;

drop trigger if exists bundle_item_policy_touch_updated_at on public.bundle_item_policy;
create trigger bundle_item_policy_touch_updated_at before update on public.bundle_item_policy
  for each row execute function app_private.touch_updated_at();

alter table public.suppliers add column if not exists bundle_default_moq numeric(18,4)
  check (bundle_default_moq is null or bundle_default_moq >= 0);
alter table public.suppliers add column if not exists container_length_mm numeric(12,2) not null default 12000
  check (container_length_mm > 0);
alter table public.suppliers add column if not exists bale_layers integer not null default 2 check (bale_layers > 0);
alter table public.suppliers add column if not exists container_fill_pct numeric(5,2) not null default 90
  check (container_fill_pct > 0 and container_fill_pct <= 100);
update public.suppliers set bundle_default_moq = 50 where supplier_code = 'HAVAS' and bundle_default_moq is null;

create or replace view public.v_mrp_supplier_defaults
with (security_invoker = true)
as
select s.id as supplier_id,
       s.supplier_code,
       s.supplier_name,
       s.lead_time_days,
       coalesce(s.buffer_days, ps.default_buffer_days) as buffer_days,
       s.container_cbm,
       s.currency_code,
       s.order_mode,
       s.bundle_default_moq,
       s.container_length_mm,
       s.bale_layers,
       s.container_fill_pct
from public.suppliers s
cross join public.planning_settings ps
where s.is_active and ps.id;

create or replace view public.v_mrp_bundle_policy
with (security_invoker = true)
as
select s.supplier_code, i.item_code as root_item_code, bp.moq_qty, bp.pcs_per_bale
from public.bundle_item_policy bp
join public.suppliers s on s.id = bp.supplier_id
join public.item_master i on i.id = bp.item_id;
revoke all on public.v_mrp_bundle_policy from anon;
grant select on public.v_mrp_bundle_policy to authenticated, service_role;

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
      not in ('TWIN', 'TWIN XL', 'TXL', 'FULL', 'FULL XL', 'FXL', 'QUEEN', 'KING');
