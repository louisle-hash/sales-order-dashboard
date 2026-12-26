// Quản trị tài khoản: ported from legacy R0e (admin-users Edge Function + set_user_report_access RPC).
import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, RefreshCw, UserPlus } from "lucide-react";
import { Panel } from "../components/ui";
import { ALL_PAGES, api, CFG, EMAIL_DOMAIN, readSession, rest, validSession } from "../lib/supabase";

export const ROLES: Record<string, string> = { admin: "Quản trị hệ thống", sales_admin: "Quản trị bán hàng", supply_admin: "Quản trị cung ứng", planner: "Nhân viên kế hoạch", sales_user: "Nhân viên bán hàng", viewer: "Người xem" };
export const PAGE_VI: Record<string, string> = {
  overview: "Tổng quan điều hành", sales: "Hiệu suất bán hàng", customers: "Khách hàng", products: "Sản phẩm & SKU", matrix: "Ma trận sản phẩm", geography: "Khu vực & địa điểm",
  supplyOverview: "Tổng quan cung ứng", forecasting: "Forecast", bom: "BOM", demand: "Nhu cầu vật tư", inventory: "Tồn kho", ongoing: "Ongoing", mrp: "MRP", supplierPricing: "Quản lý NCC",
  masterData: "Master Data", forecastSettings: "Cài đặt Forecast", dataManagement: "Quản trị dữ liệu", accountManagement: "Quản trị tài khoản",
};
const GRANTABLE = ALL_PAGES.filter((p) => p !== "accountManagement");
interface User { id: string; email: string; fullName: string; roleKey: string; isActive: boolean; lastSignInAt: string | null; allowedPages: string[]; salesPersonScope: string }

async function adminUsers<T = any>(body: Record<string, unknown>): Promise<T> {
  const s = await validSession();
  if (!s) throw new Error("Phiên đăng nhập đã hết hạn.");
  let r: Response;
  try {
    r = await fetch(`${CFG.url}/functions/v1/admin-users`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "omit" });
  } catch {
    throw new Error("Chưa kết nối được chức năng quản trị tài khoản từ địa chỉ app mới (đang chờ cập nhật phía Supabase). Tạm thời dùng màn này trên app cũ.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`);
  return j as T;
}
const username = (e: string) => { const t = (e || "").toLowerCase(); return t.endsWith(`@${EMAIL_DOMAIN}`) ? t.slice(0, -EMAIL_DOMAIN.length - 1) : t; };
const when = (d: string | null) => (d ? new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(d)) : "—");

export default function Accounts({ salespeople }: { salespeople: string[] }) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [sel, setSel] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const me = readSession()?.user.id;
  const [nu, setNu] = useState({ username: "", fullName: "", password: "", roleKey: "viewer" });
  const [pw, setPw] = useState("");

  const load = async () => {
    setErr("");
    try {
      const list = (await adminUsers<{ users: Omit<User, "allowedPages" | "salesPersonScope">[] }>({ action: "list" })).users || [];
      const scopes = await rest<{ user_id: string; scope_type: string; scope_key: string }[]>("user_access_scopes?select=user_id,scope_type,scope_key&scope_type=in.(page,salesperson)&order=user_id.asc");
      setUsers(list.map((u) => ({
        ...u,
        allowedPages: scopes.filter((s) => s.user_id === u.id && s.scope_type === "page" && GRANTABLE.includes(s.scope_key)).map((s) => s.scope_key),
        salesPersonScope: scopes.find((s) => s.user_id === u.id && s.scope_type === "salesperson")?.scope_key || "*",
      })));
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setUsers([]); }
  };
  useEffect(() => { void load(); }, []);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[a-z0-9][a-z0-9._-]{1,}$/.test(nu.username.trim().toLowerCase())) return setMsg("Tên đăng nhập chỉ gồm chữ thường, số, dấu chấm, gạch ngang.");
    if (nu.password.length < 10) return setMsg("Mật khẩu tối thiểu 10 ký tự.");
    setBusy(true); setMsg("");
    try {
      await adminUsers({ action: "create", username: nu.username.trim().toLowerCase(), fullName: nu.fullName.trim(), roleKey: nu.roleKey, password: nu.password });
      setMsg(`Đã tạo tài khoản "${nu.username.trim().toLowerCase()}". Gửi tên đăng nhập và mật khẩu cho người dùng, rồi cấp màn hình bên dưới.`);
      setNu({ username: "", fullName: "", password: "", roleKey: "viewer" });
      await load();
    } catch (e2) { setMsg(e2 instanceof Error ? e2.message : String(e2)); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!sel) return;
    if (pw && pw.length < 10) return setMsg("Mật khẩu mới tối thiểu 10 ký tự.");
    setBusy(true); setMsg("");
    try {
      const self = sel.id === me, orig = users?.find((u) => u.id === sel.id);
      await adminUsers({ action: "update", userId: sel.id, fullName: sel.fullName, roleKey: self && orig ? orig.roleKey : sel.roleKey, isActive: self ? true : sel.isActive, ...(pw ? { password: pw } : {}) });
      await api("/rest/v1/rpc/set_user_report_access", { method: "POST", body: { target_user_id: sel.id, allowed_page_ids: sel.allowedPages, sales_person_scope: !sel.salesPersonScope || sel.salesPersonScope === "*" ? null : sel.salesPersonScope } });
      setMsg(`Đã lưu tài khoản ${username(sel.email)}.`); setPw("");
      await load();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const toggle = (p: string) => sel && setSel({ ...sel, allowedPages: sel.allowedPages.includes(p) ? sel.allowedPages.filter((x) => x !== p) : [...sel.allowedPages, p] });

  return (
    <>
      <div className="section-lead">
        <div>
          <span>QUẢN TRỊ TÀI KHOẢN</span>
          <h2>Tài khoản và quyền xem màn hình</h2>
          <p>Tạo tài khoản bằng tên đăng nhập, gán vai trò, cấp từng màn hình và giới hạn dữ liệu theo nhân viên bán hàng.</p>
        </div>
        <div className="lead-stat"><span>Tài khoản</span><strong>{users ? users.length : "…"}</strong></div>
      </div>
      {err && <div className="inline-error">{err}</div>}
      {msg && <div className="inline-error" style={{ background: "#eef6f1", borderColor: "#c1dfca", color: "#1f5a35" }}>{msg}</div>}
      <div className="grid-2">
        <Panel title="Tạo tài khoản mới" sub={`Tên đăng nhập sẽ thành <tên>@${EMAIL_DOMAIN}`}>
          <form className="account-form" onSubmit={create} style={{ display: "grid", gap: 10 }}>
            <label>Tên đăng nhập<input required value={nu.username} onChange={(e) => setNu({ ...nu, username: e.target.value })} autoComplete="off" /></label>
            <label>Họ tên<input required value={nu.fullName} onChange={(e) => setNu({ ...nu, fullName: e.target.value })} /></label>
            <label>Mật khẩu ban đầu (≥ 10 ký tự)<input required type="password" minLength={10} value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} autoComplete="new-password" /></label>
            <label>Vai trò<select value={nu.roleKey} onChange={(e) => setNu({ ...nu, roleKey: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <button className="primary" disabled={busy}><UserPlus />Tạo tài khoản</button>
          </form>
        </Panel>
        <Panel title={sel ? `Sửa: ${username(sel.email)}` : "Chọn một tài khoản để sửa"} sub="Vai trò, trạng thái, mật khẩu và màn hình được xem">
          {sel ? (
            <div style={{ display: "grid", gap: 10 }}>
              <label>Họ tên<input value={sel.fullName} onChange={(e) => setSel({ ...sel, fullName: e.target.value })} /></label>
              <label>Vai trò<select disabled={sel.id === me} title={sel.id === me ? "Không thể tự đổi vai trò của tài khoản đang dùng" : undefined} value={sel.roleKey} onChange={(e) => setSel({ ...sel, roleKey: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="check"><input type="checkbox" disabled={sel.id === me} checked={sel.isActive} onChange={(e) => setSel({ ...sel, isActive: e.target.checked })} /><span>Đang hoạt động</span></label>
              <label>Đặt lại mật khẩu (để trống nếu không đổi)<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
              <label>Chỉ xem dữ liệu của nhân viên bán hàng
                <select value={sel.salesPersonScope} onChange={(e) => setSel({ ...sel, salesPersonScope: e.target.value })}>
                  <option value="*">Tất cả</option>
                  {[...new Set([...salespeople, sel.salesPersonScope].filter((x) => x && x !== "*"))].map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <div>
                <b style={{ fontSize: 12 }}>Màn hình được xem {sel.roleKey === "admin" && "(quản trị hệ thống xem được tất cả)"}</b>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(180px,1fr))", gap: 6, marginTop: 6 }}>
                  {GRANTABLE.map((p) => (
                    <label key={p} className="check" style={{ margin: 0 }}><input type="checkbox" checked={sel.allowedPages.includes(p)} onChange={() => toggle(p)} /><span>{PAGE_VI[p] || p}</span></label>
                  ))}
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="primary" onClick={() => void save()} disabled={busy}><KeyRound />Lưu thay đổi</button>
                <button className="secondary" onClick={() => { setSel(null); setPw(""); }}>Đóng</button>
              </div>
            </div>
          ) : <p className="note">Bấm một dòng trong bảng bên dưới.</p>}
        </Panel>
      </div>
      <Panel title="Danh sách tài khoản" sub="Bấm một dòng để sửa">
        <div style={{ marginBottom: 8 }}><button className="secondary" onClick={() => void load()}><RefreshCw />Tải lại</button></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Tên đăng nhập</th><th>Họ tên</th><th>Vai trò</th><th>Trạng thái</th><th className="num">Số màn</th><th>Phạm vi Sales</th><th>Đăng nhập gần nhất</th></tr></thead>
            <tbody>
              {(users || []).map((u) => (
                <tr key={u.id} className="drillable-row" tabIndex={0} onClick={() => { setSel({ ...u }); setPw(""); setMsg(""); }}>
                  <td><strong>{username(u.email)}</strong></td><td>{u.fullName}</td><td>{ROLES[u.roleKey] || u.roleKey}</td><td>{u.isActive ? "Hoạt động" : "Đã khoá"}</td>
                  <td className="num">{u.roleKey === "admin" ? "Tất cả" : u.allowedPages.length}</td><td>{u.salesPersonScope === "*" ? "Tất cả" : u.salesPersonScope}</td><td>{when(u.lastSignInAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
