-- v_mrp_open_purchases: expose the PO line number and a unique line id so consumers can tell
-- real separate PO lines (same PO, item, date and qty on different Fishbowl lines) from
-- duplicates. Columns are appended; existing columns unchanged.
create or replace view public.v_mrp_open_purchases
with (security_invoker = true)
as
select i.item_code, s.supplier_code, x.po_number, x.open_qty, x.eta_date, x.source,
       x.po_line_no, x.line_id
from (
  select inbound_supply.item_id, inbound_supply.supplier_id,
         coalesce(inbound_supply.po_number, 'MANUAL') as po_number,
         inbound_supply.open_qty, inbound_supply.eta_date, 'inbound_supply'::text as source,
         inbound_supply.po_line_no, inbound_supply.id as line_id
  from public.inbound_supply
  where inbound_supply.status in ('open', 'in_transit') and inbound_supply.open_qty > 0
  union all
  select l.item_id, h.supplier_id, h.po_number, l.ordered_qty - l.received_qty,
         coalesce(l.eta_date, l.due_date, h.expected_date), 'purchase_order_line'::text,
         l.line_no, l.id
  from public.purchase_order_line l
  join public.purchase_order_header h on h.id = l.po_id
  where h.status in ('approved', 'ordered', 'partial') and l.ordered_qty > l.received_qty
) x
join public.item_master i on i.id = x.item_id
left join public.suppliers s on s.id = x.supplier_id;
