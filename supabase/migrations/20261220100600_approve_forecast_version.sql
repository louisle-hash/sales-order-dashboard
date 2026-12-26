-- SUPPLY PLANNING v2 — 7: approve a (draft/submitted) forecast version from the app.
-- One current approved version: other 'approved' versions become 'archived'
-- ('locked' versions are left as they are). start_mrp_run then picks this one.

create or replace function public.approve_forecast_version(p_version_id uuid)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_status text;
begin
  perform app_private.assert_planner();
  select status into v_status from public.forecast_version where id = p_version_id for update;
  if not found then
    raise exception 'Phiên bản forecast % không tồn tại', p_version_id;
  end if;
  if v_status not in ('draft', 'submitted', 'approved') then
    raise exception 'Phiên bản forecast đang ở trạng thái %, không duyệt được', v_status;
  end if;
  if not exists (select 1 from public.forecast_line where version_id = p_version_id) then
    raise exception 'Phiên bản forecast chưa có dòng nào';
  end if;

  update public.forecast_version
  set status = 'archived'
  where status = 'approved' and id <> p_version_id;

  update public.forecast_version
  set status = 'approved', approved_by = (select auth.uid()), approved_at = now()
  where id = p_version_id;
end;
$$;

revoke all on function public.approve_forecast_version(uuid) from public, anon;
grant execute on function public.approve_forecast_version(uuid) to authenticated, service_role;
