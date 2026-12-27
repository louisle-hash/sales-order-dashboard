// Quản trị tài khoản: ported 1:1 from legacy R0e (admin-users Edge Function + set_user_report_access RPC).
import { Fragment, useEffect, useState, type FormEvent } from "react";
import { ChevronDown, ChevronRight, CircleCheck, KeyRound, RefreshCw, Save, ShieldCheck, UserCog, UserPlus } from "lucide-react";
import { CFG, EMAIL_DOMAIN, readSession, rest, validSession } from "../lib/supabase";
import { loc } from "../lib/i18n";

const MIN_PW = 8;
const ROLE_ORDER = ["admin", "sales_admin", "supply_admin", "planner", "sales_user", "viewer"];
export const ROLES: Record<string, string> = { admin: "Quản trị hệ thống", sales_admin: "Quản trị bán hàng", supply_admin: "Quản trị cung ứng", planner: "Nhân viên kế hoạch", sales_user: "Nhân viên bán hàng", viewer: "Người xem" };
/** Grantable report screens and their groups (legacy qb). */
export const REPORT_PAGES: { id: string; group: "sales" | "supply" | "system"; vi: string }[] = [
  { id: "overview", group: "sales", vi: "Tổng quan điều hành" }, { id: "sales", group: "sales", vi: "Hiệu suất bán hàng" }, { id: "customers", group: "sales", vi: "Khách hàng" },
  { id: "products", group: "sales", vi: "Sản phẩm & SKU" }, { id: "matrix", group: "sales", vi: "Ma trận sản phẩm" }, { id: "geography", group: "sales", vi: "Khu vực & địa điểm" },
  { id: "supplyOverview", group: "supply", vi: "Tổng quan cung ứng" }, { id: "forecasting", group: "supply", vi: "Forecast & phê duyệt" }, { id: "bom", group: "supply", vi: "BOM" },
  { id: "demand", group: "supply", vi: "Nhu cầu vật tư" }, { id: "inventory", group: "supply", vi: "Inventory" }, { id: "ongoing", group: "supply", vi: "Ongoing" },
  { id: "mrp", group: "supply", vi: "MRP & kế hoạch đặt hàng NCC" }, { id: "supplierPricing", group: "supply", vi: "Quản lý NCC" },
  { id: "masterData", group: "system", vi: "Master Data" }, { id: "forecastSettings", group: "system", vi: "Cài đặt Forecast" }, { id: "dataManagement", group: "system", vi: "Quản trị dữ liệu" },
];
const GROUPS = [{ id: "sales", vi: "Phân tích bán hàng" }, { id: "supply", vi: "Hoạch định cung ứng" }, { id: "system", vi: "Công cụ hệ thống" }];
const GRANTABLE = new Set(REPORT_PAGES.map((p) => p.id));
const ALL = "*";
interface User { id: string; email: string; fullName: string; roleKey: string; isActive: boolean; lastSignInAt: string | null; allowedPages: string[]; salesPersonScope: string }

async function adminUsers<T = any>(body: Record<string, unknown>): Promise<T> {
  const s = await validSession();
  if (!s) throw new Error("Phiên đăng nhập đã hết hạn.");
  const r = await fetch(`${CFG.url}/functions/v1/admin-users`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "omit" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Lỗi ${r.status}`);
  return j as T;
}
const norm = (u: Partial<User>) => ({ allowedPages: [...new Set((u.allowedPages || []).filter((p) => GRANTABLE.has(p)))], salesPersonScope: (u.salesPersonScope || "").trim() || ALL });
async function listUsers(): Promise<User[]> {
  const users = (await adminUsers<{ users: User[] }>({ action: "list" })).users || [];
  const scopes = await rest<{ user_id: string; scope_type: string; scope_key: string }[]>("user_access_scopes?select=user_id,scope_type,scope_key&scope_type=in.(page,salesperson)&order=user_id.asc,scope_type.asc,scope_key.asc");
  return users.map((u) => {
    const mine = scopes.filter((s) => s.user_id === u.id);
    return { ...u, ...norm({ allowedPages: mine.filter((s) => s.scope_type === "page").map((s) => s.scope_key), salesPersonScope: mine.find((s) => s.scope_type === "salesperson")?.scope_key || "" }) };
  });
}
const username = (e: string) => { const t = (e || "").trim().toLowerCase(), d = `@${EMAIL_DOMAIN}`; return t.endsWith(d) ? t.slice(0, -d.length) : t; };
const when = (d: string | null) => { if (!d) return "—"; const t = new Date(d); return Number.isNaN(t.getTime()) ? "—" : new Intl.DateTimeFormat(loc(), { dateStyle: "medium", timeStyle: "short" }).format(t); };

export default function Accounts({ salespeople }: { salespeople: string[] }) {
  const me = readSession()?.user.id;
  const [users, setUsers] = useState<User[]>([]);
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(""), [isErr, setIsErr] = useState(false);
  const [nuUser, setNuUser] = useState(""), [nuName, setNuName] = useState(""), [nuPw, setNuPw] = useState(""), [nuRole, setNuRole] = useState("viewer");
  const [open, setOpen] = useState<string | null>(null);
  const [pw, setPw] = useState<Record<string, string>>({});
  const fail = (e: unknown) => { setIsErr(true); setMsg(e instanceof Error ? e.message : String(e)); };
  const load = async () => {
    setLoading(true); setMsg("");
    try { setUsers(await listUsers()); } catch (e) { setIsErr(true); setMsg(e instanceof Error ? e.message : "Không thể tải danh sách tài khoản."); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  const patch = (id: string, p: Partial<User>) => setUsers((l) => l.map((u) => (u.id === id ? { ...u, ...p } : u)));
  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[a-z0-9][a-z0-9._-]{1,}$/.test(nuUser.trim().toLowerCase())) { setIsErr(true); setMsg("Tên đăng nhập từ 2 ký tự, chỉ dùng chữ, số, dấu chấm, gạch dưới hoặc gạch ngang."); return; }
    setBusy(true); setMsg("");
    try {
      await adminUsers({ action: "create", username: nuUser, fullName: nuName, roleKey: nuRole, password: nuPw });
      const u = nuUser.trim().toLowerCase();
      setNuUser(""); setNuName(""); setNuPw(""); setNuRole("viewer"); setIsErr(false);
      setMsg(`Đã tạo tài khoản "${u}". Gửi tên đăng nhập và mật khẩu cho người dùng, rồi cấp màn hình bên dưới.`);
      setUsers(await listUsers());
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const save = async (u: User) => {
    const np = (pw[u.id] || "").trim();
    if (np && np.length < MIN_PW) { setIsErr(true); setMsg(`Mật khẩu mới phải có ít nhất ${MIN_PW} ký tự.`); return; }
    setBusy(true); setMsg("");
    try {
      const r = await adminUsers<{ user: User }>({ action: "update", userId: u.id, fullName: u.fullName, roleKey: u.roleKey, isActive: u.isActive, ...(np ? { password: np } : {}) });
      if (!r.user) throw new Error("The updated account was not returned.");
      await rest("rpc/set_user_report_access", { method: "POST", body: { target_user_id: u.id, allowed_page_ids: u.allowedPages, sales_person_scope: !u.salesPersonScope || u.salesPersonScope === ALL ? null : u.salesPersonScope } });
      patch(u.id, { ...r.user, ...norm(u) });
      setPw((x) => ({ ...x, [u.id]: "" }));
      setIsErr(false); setMsg(np ? "Đã cập nhật tài khoản và đặt lại mật khẩu." : "Đã cập nhật tài khoản.");
    } catch (e) { fail(e); await load(); } finally { setBusy(false); }
  };
  const toggle = (u: User, id: string) => patch(u.id, { allowedPages: u.allowedPages.includes(id) ? u.allowedPages.filter((p) => p !== id) : [...u.allowedPages, id] });
  const scopes = [...new Set([...salespeople, ...users.map((u) => u.salesPersonScope).filter((s) => s && s !== ALL)])].sort();

  return (
    <>
      <section className="account-admin-hero">
        <div><span>QUẢN TRỊ TRUY CẬP</span><h2>Quản trị tài khoản</h2><p>Tạo người dùng, gán vai trò và khóa quyền truy cập trên toàn hệ thống.</p></div>
        <div className="account-admin-total"><UserCog /><strong>{users.length}</strong><small>tài khoản</small></div>
      </section>
      {msg ? <div className={isErr ? "account-admin-message error" : "account-admin-message"} role={isErr ? "alert" : "status"}>{isErr ? <ShieldCheck /> : <CircleCheck />}<span>{msg}</span></div> : null}
      <section className="panel account-invite">
        <div className="panel-head"><div><h2>Tạo tài khoản mới</h2><p>Tài khoản dùng được ngay. Chuyển tên đăng nhập và mật khẩu cho người dùng.</p></div><UserPlus /></div>
        <form onSubmit={create}>
          <label htmlFor="new-account-name">Họ và tên<input id="new-account-name" value={nuName} onChange={(e) => setNuName(e.target.value)} required /></label>
          <label htmlFor="new-account-username">Tên đăng nhập<input id="new-account-username" type="text" autoComplete="off" spellCheck={false} value={nuUser} pattern="[A-Za-z0-9][A-Za-z0-9._-]{1,}" title="Từ 2 ký tự, chỉ dùng chữ, số, dấu chấm, gạch dưới hoặc gạch ngang." placeholder="vd: jm" onChange={(e) => setNuUser(e.target.value)} required /></label>
          <label htmlFor="new-account-password">Mật khẩu<input id="new-account-password" type="text" autoComplete="new-password" spellCheck={false} value={nuPw} minLength={MIN_PW} placeholder={`Tối thiểu ${MIN_PW} ký tự`} onChange={(e) => setNuPw(e.target.value)} required /></label>
          <label htmlFor="new-account-role">Vai trò<select id="new-account-role" value={nuRole} onChange={(e) => setNuRole(e.target.value)}>{ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}</select></label>
          <button className="primary" disabled={busy}><UserPlus />Tạo tài khoản</button>
        </form>
      </section>
      <section className="panel account-directory">
        <div className="panel-head"><div><h2>Danh sách tài khoản</h2><p>Vô hiệu hóa tài khoản sẽ chặn đăng nhập và thu hồi quyền dữ liệu.</p></div><button className="secondary" onClick={() => void load()} disabled={loading || busy}><RefreshCw />Làm mới</button></div>
        {loading ? <div className="account-directory-loading"><RefreshCw />Đang tải tài khoản…</div> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Người dùng</th><th>Vai trò</th><th>Trạng thái</th><th>Quyền báo cáo</th><th>Sales Person</th><th>Đăng nhập gần nhất</th><th>Thao tác</th></tr></thead>
              <tbody>
                {users.map((u) => {
                  const self = u.id === me, isOpen = open === u.id, admin = u.roleKey === "admin", name = username(u.email);
                  return (
                    <Fragment key={u.id}>
                      <tr>
                        <td><input className="account-name-input" aria-label={`Họ tên của ${name}`} value={u.fullName} onChange={(e) => patch(u.id, { fullName: e.target.value })} /><small>{name}</small></td>
                        <td><select aria-label={`Vai trò của ${name}`} value={u.roleKey} disabled={self} onChange={(e) => patch(u.id, { roleKey: e.target.value })}>{ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}</select></td>
                        <td><label className="account-active-toggle"><input type="checkbox" checked={u.isActive} disabled={self} onChange={(e) => patch(u.id, { isActive: e.target.checked })} /><span>{u.isActive ? "Đang hoạt động" : "Đã khóa"}</span></label></td>
                        <td><button type="button" className="account-access-summary" onClick={() => setOpen(isOpen ? null : u.id)}>{isOpen ? <ChevronDown /> : <ChevronRight />}<span>{admin ? "Toàn bộ màn hình" : `${u.allowedPages.length} màn hình`}</span></button></td>
                        <td>
                          <select aria-label={`Sales Person ${name}`} value={admin ? ALL : u.salesPersonScope} disabled={admin} onChange={(e) => patch(u.id, { salesPersonScope: e.target.value })}>
                            <option value={ALL}>Tất cả Sales Person</option>
                            {scopes.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </td>
                        <td>{when(u.lastSignInAt)}</td>
                        <td><button className="secondary account-save" disabled={busy} onClick={() => void save(u)}><Save />Lưu</button></td>
                      </tr>
                      {isOpen ? (
                        <tr className="account-access-detail-row">
                          <td colSpan={7}>
                            <div className="account-password-reset">
                              <KeyRound />
                              <label htmlFor={`reset-password-${u.id}`}>Đặt lại mật khẩu<input id={`reset-password-${u.id}`} type="text" autoComplete="new-password" spellCheck={false} value={pw[u.id] || ""} placeholder={`Để trống nếu giữ mật khẩu cũ · tối thiểu ${MIN_PW} ký tự`} onChange={(e) => setPw((x) => ({ ...x, [u.id]: e.target.value }))} /></label>
                              <small>Mật khẩu mới được áp dụng khi bấm Lưu ở dòng phía trên.</small>
                            </div>
                            <div className="account-access-editor">
                              <div className="account-access-editor-head">
                                <div><strong>Màn hình được phép xem</strong><p>Tài khoản chỉ nhìn thấy các màn hình được chọn bên dưới.</p></div>
                                {admin ? null : <div><button type="button" onClick={() => patch(u.id, { allowedPages: REPORT_PAGES.map((p) => p.id) })}>Chọn tất cả</button><button type="button" onClick={() => patch(u.id, { allowedPages: [] })}>Bỏ chọn</button></div>}
                              </div>
                              {admin ? <div className="account-admin-unrestricted"><ShieldCheck />Quản trị viên luôn có toàn quyền màn hình và dữ liệu.</div> : (
                                <div className="account-page-groups">
                                  {GROUPS.map((g) => (
                                    <fieldset key={g.id}>
                                      <legend>{g.vi}</legend>
                                      {REPORT_PAGES.filter((p) => p.group === g.id).map((p) => <label key={p.id}><input type="checkbox" checked={u.allowedPages.includes(p.id)} onChange={() => toggle(u, p.id)} /><span>{p.vi}</span></label>)}
                                    </fieldset>
                                  ))}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
