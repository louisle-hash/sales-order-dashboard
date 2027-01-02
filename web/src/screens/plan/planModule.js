// @ts-nocheck
/* eslint-disable */
import { isEn, loc, monShort } from "../../lib/i18n";
import { cmpBySize } from "../../lib/supplyCommon";
import { readStored, stampOf, writeStored } from "../../lib/dataCache";
/* Hoạch định cung ứng – supply planning module.
 * Plain script, no build step. Reads Supabase (project qkomdvikqfptfdhbedny) over REST with the
 * signed-in user's session, the same session the main dashboard stores in localStorage, so a user
 * who is signed in there is signed in here too. Only the publishable key is in this file.
 * Tables/RPCs: supabase/migrations (existing) + supply-planning v2 contract (planning_cycle,
 * mrp_run, mrp_item_month, mrp_alert, supplier_order_plan(_line), suppliers.lead_time_days ...).
 */

/* ------------------------------------------------------------------ config & session */
const DEFAULT_CFG = { url: "https://qkomdvikqfptfdhbedny.supabase.co", anonKey: "sb_publishable_OBhSH1zkOqALXir7D7gVXw_8ZOvNyez" };
const EMAIL_DOMAIN = "americanstarus.com";
const SUPPLY_PAGES = ["supplyOverview", "forecasting", "bom", "demand", "inventory", "ongoing", "mrp", "supplierPricing"];

function loadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem("american-star-supabase-config-v2") || "null");
    if (c && typeof c.url === "string" && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(c.url) && typeof c.anonKey === "string" && c.anonKey) return { url: c.url.replace(/\/$/, ""), anonKey: c.anonKey };
  } catch (e) { /* ignore */ }
  return DEFAULT_CFG;
}
const CFG = loadCfg();
const REF = new URL(CFG.url).hostname.split(".")[0];
const SESSION_KEY = `american-star-auth-v2-${REF}`; // same key the main dashboard uses

function readSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    if (s && typeof s.access_token === "string" && typeof s.refresh_token === "string" && s.user && typeof s.user.id === "string") return s;
  } catch (e) { /* ignore */ }
  return null;
}
function normSession(t) {
  if (!t || typeof t.access_token !== "string" || typeof t.refresh_token !== "string" || !t.user || typeof t.user.id !== "string") return null;
  const exp = Number(t.expires_in) || 3600;
  return {
    access_token: t.access_token, refresh_token: t.refresh_token, expires_in: exp,
    expires_at: Number(t.expires_at) || Math.floor(Date.now() / 1000) + exp, token_type: t.token_type || "bearer",
    user: { id: t.user.id, email: typeof t.user.email === "string" ? t.user.email : undefined, user_metadata: t.user.user_metadata && typeof t.user.user_metadata === "object" ? t.user.user_metadata : undefined },
  };
}
function writeSession(s) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s)); else localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new CustomEvent("american-star-auth-changed"));
}
async function authCall(path, body, token) {
  const r = await fetch(`${CFG.url}/auth/v1/${path}`, {
    method: "POST", credentials: "omit",
    headers: { apikey: CFG.anonKey, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body || {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Lỗi đăng nhập (${r.status})`);
  return j;
}
let refreshing = null;
async function validSession() {
  const s = readSession();
  if (!s) return null;
  if (s.expires_at - Math.floor(Date.now() / 1000) > 90) return s;
  refreshing = refreshing || authCall("token?grant_type=refresh_token", { refresh_token: s.refresh_token })
    .then((j) => { const n = normSession(j); writeSession(n); return n; })
    .catch(() => { writeSession(null); return null; })
    .finally(() => { refreshing = null; });
  return refreshing;
}
async function signIn(user, password) {
  const login = user.trim().toLowerCase();
  const email = login.includes("@") ? login : `${login}@${EMAIL_DOMAIN}`;
  const j = await authCall("token?grant_type=password", { email, password });
  const s = normSession(j);
  if (!s) throw new Error("Supabase không trả về phiên đăng nhập hợp lệ.");
  writeSession(s);
  return s;
}
async function signOut() {
  const s = readSession();
  try { if (s) await authCall("logout", {}, s.access_token); } catch (e) { /* ignore */ }
  writeSession(null);
}

/* ------------------------------------------------------------------ REST */
class ApiError extends Error { constructor(msg, status, code) { super(msg); this.status = status; this.code = code; } }
const isMissing = (e) => e instanceof ApiError && (e.code === "PGRST205" || e.code === "42P01" || e.code === "PGRST202" || e.code === "42883" || e.code === "42703" || e.code === "PGRST200");

/* U117/U118: every write bumps S.rev before and after, so a background read that overlapped it is dropped. */
const isWrite = (opt) => !!opt.method && !/^(GET|HEAD)$/i.test(opt.method);
async function api(path, opt = {}) {
  if (!isWrite(opt)) return apiRaw(path, opt);
  S.rev++;
  try { return await apiRaw(path, opt); } finally { S.rev++; }
}
async function apiRaw(path, opt = {}) {
  const s = await validSession();
  if (!s) throw new ApiError("Phiên đăng nhập đã hết hạn.", 401, "auth");
  const headers = { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, ...(opt.headers || {}) };
  if (opt.body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(`${CFG.url}${path}`, { method: opt.method || "GET", headers, body: opt.body === undefined ? undefined : JSON.stringify(opt.body), cache: "no-store", credentials: "omit" });
  const text = await r.text();
  let j = null;
  try { j = text ? JSON.parse(text) : null; } catch (e) { j = text; }
  if (!r.ok) {
    const msg = (j && (j.message || j.error || j.msg)) || `Lỗi ${r.status}`;
    throw new ApiError(String(msg), r.status, j && j.code);
  }
  return { data: j, headers: r.headers };
}
const rest = (q, opt) => api(`/rest/v1/${q}`, opt).then((r) => r.data);
/* Speed (Louis 2026-12-27): page 1 brings the row count, the other pages load 6 at a time instead of one after another. */
async function restAll(q) {
  const first = await api(`/rest/v1/${q}`, { headers: { Range: "0-999", Prefer: "count=exact" } });
  const rows = first.data || [];
  if (rows.length < 1000) return rows;
  const n = Number((first.headers.get("content-range") || "").split("/").pop());
  const page = (from) => api(`/rest/v1/${q}`, { headers: { Range: `${from}-${from + 999}` } }).then((r) => r.data || []);
  if (!Number.isFinite(n)) { const out = [...rows]; for (let from = 1000; ; from += 1000) { const d = await page(from); out.push(...d); if (d.length < 1000) return out; } }
  const pages = Math.ceil(n / 1000), out = [rows];
  for (let p = 1; p < pages; p += 6) out.push(...(await Promise.all(Array.from({ length: Math.min(6, pages - p) }, (_, k) => page((p + k) * 1000)))));
  return out.flat();
}
async function restCount(table, filter = "") {
  const { headers } = await api(`/rest/v1/${table}?select=id${filter}`, { method: "HEAD", headers: { Prefer: "count=exact", Range: "0-0" } });
  const n = Number((headers.get("content-range") || "").split("/").pop());
  return Number.isFinite(n) ? n : 0;
}
const rpc = (fn, args) => rest(`rpc/${fn}`, { method: "POST", body: args || {} });

/* ------------------------------------------------------------------ helpers */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n0 = (v) => new Intl.NumberFormat("en-US").format(Math.round(Number(v) || 0));
const usd = (v) => "$" + new Intl.NumberFormat("en-US").format(Math.round(Number(v) || 0));
const num = (v) => (v == null || v === "" ? null : Number(v));
const V = (vi, en) => (isEn() ? en : vi); // whole phrases that mix text and numbers inside markup
const days = (n) => V(`${n} ngày`, `${n} days`);
/* MRP engine alert messages are Vietnamese (packages/mrp-engine); English view rewrites the known shapes. */
const ALERT_EN = [
  [/^(.+?): collection chọn đặt BTP từ Havas nhưng BOM BTP thiếu Cover hoặc Foam Box; MRP vẫn đặt Havas theo BOM này \(forecast (.+?)\)\. Cần kiểm tra\/bổ sung BOM đặt BTP từ HV\.$/, "$1: the collection is set to Havas semi-finished (BTP) but its BTP BOM lacks a Cover or Foam Box; MRP still orders from Havas with this BOM (forecast $2). Check / complete the Havas BTP BOM."], /* U135 */
  [/^(.+?): collection chọn đặt BTP từ Havas nhưng chưa có BOM đặt BTP từ HV, nên vật tư của mã này \(forecast (.+?)\) chưa được tính\. Cần bổ sung BOM đặt BTP từ HV\.$/, "$1: the collection is set to Havas semi-finished (BTP) but has no Havas BTP BOM, so its materials (forecast $2) are not counted. A Havas BTP BOM is needed."],
  [/^(.+?): collection chọn tự sản xuất tại AS nhưng chưa có BOM sản xuất tại AS, nên vật tư của mã này \(forecast (.+?)\) chưa được tính\. Cần bổ sung BOM sản xuất tại AS\.$/, "$1: the collection is set to be made at AS but has no AS production BOM, so its materials (forecast $2) are not counted. An AS production BOM is needed."],
  [/^(.+?): có (.+?) NCC \((.+?)\) nhưng chưa chọn NCC chính; đang tạm tính theo (.+?)\. Cần chọn NCC chính\.$/, "$1: has $2 suppliers ($3) but no main supplier is chosen; temporarily planned with $4. A main supplier must be chosen."],
  /* U86: BOM alerts (engine mrp.ts) */
  [/^(.+?): có forecast \((.+?)\) nhưng chưa có BOM, nên vật tư của mã này chưa được tính\. Cần khai báo BOM\.$/, "$1: has forecast ($2) but no BOM, so its materials are not counted. A BOM is needed."],
  [/^(.+?): có nhiều phiên bản BOM nhưng chưa chọn bản dùng cho MRP, nên vật tư của mã này \(forecast (.+?)\) chưa được tính\. Cần chọn BOM\.$/, "$1: has several BOM versions but none is chosen for MRP, so its materials (forecast $2) are not counted. Choose a BOM."],
  [/^(.+?): có (.+?) phiên bản BOM nhưng chưa chọn bản dùng cho MRP, nên vật tư của mã này \(forecast (.+?)\) chưa được tính\. Cần chọn BOM\.$/, "$1: has $2 BOM versions but none is chosen for MRP, so its materials (forecast $3) are not counted. Choose a BOM."],
  [/^PO (.+?) quá ngày về dự kiến \((.+?)\), còn (.+?) chưa nhận\. Cần NCC xác nhận ETA mới\.$/, "PO $1 is past its expected arrival ($2), $3 still not received. The supplier must confirm a new ETA."],
  [/^Mã (.+?) có nhu cầu nhưng chưa gán NCC \(chính sách mua: MOQ, bội số\.\.\.\)\.$/, "Item $1 has demand but no supplier assigned (purchasing policy: MOQ, multiple...)."],
  [/^Mã (.+?): NCC (.+?) chưa khai báo leadtime\.$/, "Item $1: supplier $2 has no lead time."],
  [/^(.+?) tháng (.+?): tồn dự kiến (.+?) vượt mức tối đa (.+?) \(tồn an toàn \+ (.+?) tháng\)\. Cân nhắc dời PO đang về\.$/, "$1 month $2: projected stock $3 exceeds the maximum $4 (safety stock + $5 months). Consider moving open POs."],
  [/^(.+?): hết hàng từ tháng (.+?) \(thiếu tối đa (.+?)\); đặt mới phải mất (.+?) ngày\. Cần expedite PO đang về hoặc điều chuyển hàng\.$/, "$1: out of stock from $2 (short up to $3); a new order takes $4 days. Expedite open POs or transfer stock."],
  [/^(.+?): tồn dự kiến xuống (.+?) \(dưới tồn an toàn (.+?)\) từ tháng (.+?), (.+?) tháng chưa kịp đặt mới\. Chưa hết hàng; theo dõi hoặc kéo sớm PO đang về\.$/, "$1: projected stock falls to $2 (below safety stock $3) from $4, $5 months before a new order can arrive. Not out of stock yet; monitor or pull open POs forward."],
];
/* U208/U211: Havas set plan messages (engine 0.11.0 mrp.ts setPlanSummary), translated part by part */
const SET_EN = [
  [/THIẾU (\d+) bộ trước khi hàng mới về - đẩy nhanh hàng trên biển/g, "SHORT $1 sets before the new goods arrive - expedite goods at sea"],
  [/ĐẶT (\d+) bộ \(về ([^)]+)\)/g, "ORDER $1 sets (arriving $2)"],
  [/ - MOQ làm vượt tồn tối đa, cần duyệt/g, " - the MOQ goes over the maximum stock, needs review"],
  [/DƯ (\d+) bộ - tồn cuối kỳ (\S+) vượt tồn tối đa, KHÔNG ĐẶT/g, "EXCESS $1 sets - closing stock $2 is over the maximum stock, DO NOT ORDER"],
  [/Dưới tồn an toàn nhưng tồn \+ hàng về còn đủ bán hơn ([\d.,]+) tháng - chưa đặt/g, "Below safety stock, but stock + arrivals still cover more than $1 months - not ordering yet"],
  [/Dưới tồn an toàn nhưng chưa tới kỳ đặt \(đơn kỳ sau sẽ bù\)/g, "Below safety stock, but not yet time to order (the next cycle's order covers it)"],
  [/Đủ hàng - không cần đặt/g, "Enough stock - no order needed"],
];
export const setMsgText = (t, fallback = "") => { const x = String(t ?? ""); if (!isEn()) return x; const y = SET_EN.reduce((a, [re, en]) => a.replace(re, en), x); return /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(y) ? fallback || y : y; }; /* U211: unknown wording → the level text */
const alertText = (m) => { const t = String(m ?? "").replace(/(\d{4})-(\d{2})(?!-)/g, (x, y, mm) => mlabL(`${y}-${mm}`)); if (!isEn()) return t; for (const [re, en] of ALERT_EN) if (re.test(t)) return t.replace(re, en); if (SET_EN.some(([re]) => { re.lastIndex = 0; return re.test(t); })) return setMsgText(t);
  // unknown shape: translate the common phrases so no Vietnamese is left in the middle of English text
  return [["hết hàng", "out of stock"], ["tồn an toàn", "safety stock"], ["tồn dự kiến", "projected stock"], ["chưa khai báo leadtime", "has no lead time"], ["từ tháng", "from"], ["tháng", "month"], ["Mã ", "Item "], ["thiếu", "short"]]
    .reduce((x, [vi, en]) => x.split(vi).join(en), t); };
const iso = (d) => (d ? String(d).slice(0, 10) : null);
const ym = (d) => (d ? String(d).slice(0, 7) : null);
const dmy = (d) => { if (!d) return "—"; const [y, m, dd] = iso(d).split("-"); return isEn() ? `${m}/${dd}/${y}` : `${dd}/${m}/${y}`; };
const dm = (d) => { if (!d) return "—"; const [, m, dd] = iso(d).split("-"); return isEn() ? `${m}/${dd}` : `${dd}/${m}`; };
const mlab = (m) => { const [y, mm] = ym(m).split("-"); return isEn() ? `${monShort(+mm)} ${y.slice(2)}` : `T${+mm}/${y.slice(2)}`; };
const mlabL = (m) => { const [y, mm] = ym(m).split("-"); return isEn() ? `${monShort(+mm)} ${y}` : `Tháng ${+mm}/${y}`; };
const dnum = (d) => { if (!d) return NaN; const [y, m, dd] = iso(d).split("-").map(Number); return Date.UTC(y, m - 1, dd) / 864e5; };
const addDays = (d, k) => new Date((dnum(d) + k) * 864e5).toISOString().slice(0, 10);
const todayLocal = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
const ageDays = (d) => (d ? dnum(todayLocal()) - dnum(iso(d)) : null);
const ICON = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>', chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5M17 11a3 3 0 1 0 0-6M21 20c0-2-1.5-4-4-4.6"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>', grid: '<rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>',
  pin: '<path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>', gauge: '<path d="M12 14l4-4"/><path d="M3.5 18a10 10 0 1 1 17 0"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>', layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>', play: '<circle cx="12" cy="12" r="9"/><path d="M10 8l6 4-6 4z"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  truck: '<path d="M2 6h11v10H2zM13 10h5l3 3v3h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>', check: '<path d="M5 12l5 5 9-10"/>', send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
  down: '<path d="M12 3v12M6 10l6 6 6-6M4 21h16"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', out: '<path d="M9 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4M16 17l5-5-5-5M21 12H9"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>',
};
const ic = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;
const SUPCOL = ["#163e6c", "#d97706", "#139c8c", "#2f6da1", "#7c5aa6", "#5f7f9b", "#8da4b8", "#b1c0cc"];
const OPENCOL = "#b1c0cc";
function toast(t) { const e = $("toast"); if (!e) return; e.textContent = t; e.style.display = "block"; clearTimeout(toast.h); toast.h = setTimeout(() => (e.style.display = "none"), 4500); }
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(x || 1))); const f = x / p; return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p; }

/* ------------------------------------------------------------------ state */
const S = { poBy: (typeof sessionStorage !== "undefined" && sessionStorage.getItem("po-by")) || "sup", poGroup: "", poSupGrp: "", keepRows: new Set(), checked: false, rev: 0, loadSeq: 0, session: null, profile: null, allowed: [], data: null, loading: false, err: null, sup: null, item: null, bundles: new Set() };
const can = {
  edit: () => ["admin", "supply_admin", "planner"].includes(S.profile?.role_key),
  approve: () => ["admin", "supply_admin"].includes(S.profile?.role_key),
};

async function loadProfile() {
  const uid = encodeURIComponent(S.session.user.id);
  const p = (await rest(`user_profiles?select=user_id,email,full_name,role_key,is_active&user_id=eq.${uid}&limit=1`))[0];
  if (!p) throw new Error("Tài khoản chưa được cấp hồ sơ người dùng. Liên hệ quản trị viên.");
  if (!p.is_active) throw new Error("Tài khoản này đã bị khoá.");
  S.profile = p;
  if (p.role_key === "admin") { S.allowed = SUPPLY_PAGES; return; }
  const scopes = await rest(`user_access_scopes?select=scope_type,scope_key&user_id=eq.${uid}&scope_type=eq.page`);
  S.allowed = scopes.map((s) => s.scope_key).filter((k) => SUPPLY_PAGES.includes(k));
}

/* Freshness of every source the plan depends on (existing import tables). */
async function loadFreshness() {
  const one = async (q) => { try { return (await rest(q))[0] || null; } catch (e) { return isMissing(e) ? null : { error: e.message }; } };
  const [sales, parts, bom, po, inv] = await Promise.all([
    one("dashboard_imports?select=data_through_date,imported_at,row_count&import_status=eq.complete&order=imported_at.desc&limit=1"),
    one("part_master_imports?select=imported_at,row_count,active_row_count&import_status=eq.complete&order=imported_at.desc&limit=1"),
    one("bom_imports?select=imported_at,bom_count&import_status=eq.complete&order=imported_at.desc&limit=1"),
    one("purchase_order_imports?select=data_through_date,imported_at,po_count&import_status=eq.complete&order=imported_at.desc&limit=1"),
    one("v_latest_inventory_import?select=id").then((v) => (v && v.id ? one(`inventory_imports?select=*&id=eq.${v.id}&import_status=eq.complete`) : one("inventory_imports?select=*&import_status=eq.complete&order=snapshot_date.desc.nullslast,imported_at.desc&limit=1"))).catch(() => one("inventory_imports?select=*&import_status=eq.complete&order=snapshot_date.desc.nullslast,imported_at.desc&limit=1")), /* U110 */
  ]);
  let suppliers = 0;
  try { suppliers = await restCount("suppliers", "&is_active=eq.true"); } catch (e) { suppliers = 0; }
  return { sales, parts, bom, po, inv, suppliers };
}

async function loadPlanning() {
  const D = { installed: true, settings: null, cycle: null, run: null, lastRun: null, items: [], months: [], alerts: [], plans: [], suppliers: [], policies: [], issues: [] };
  try {
    D.settings = (await rest("planning_settings?select=*&limit=1"))[0] || null;
  } catch (e) { if (isMissing(e)) { D.installed = false; return D; } throw e; }
  const [suppliers, runs, cycles] = await Promise.all([
    rest("suppliers?select=id,supplier_code,supplier_name,lead_time_days,order_mode,buffer_days,container_cbm,is_active,source_vendor_name&is_active=eq.true&order=supplier_name.asc"),
    rest("mrp_run?select=id,run_name,run_date,status,created_at,completed_at,error_message,planning_cycle_id,engine_version,summary&order=created_at.desc&limit=10"),
    rest("planning_cycle?select=*&order=cycle_month.desc&limit=1"),
  ]);
  D.suppliers = suppliers;
  D.lastRun = runs[0] || null;
  D.run = runs.find((r) => r.status === "completed" || r.status === "approved") || null;
  D.cycle = (D.run && D.run.planning_cycle_id && (await rest(`planning_cycle?select=*&id=eq.${D.run.planning_cycle_id}`))[0]) || cycles[0] || null;
  const jobs = [
    restAll("supplier_item_policy?select=id,supplier_id,item_id,is_preferred,lead_time_days_override,moq_qty,order_multiple,safety_stock_qty,unit_cbm,unit_cost,supplier_item_code,item:item_master(item_code,item_name)&order=supplier_id.asc,id.asc").then((x) => (D.policies = x)),
    restAll("v_mrp_data_issues?select=issue_type,entity_code,message&issue_type=in.(bundle_without_pcs_per_bale,bundle_without_bale_width)&order=issue_type.asc,entity_code.asc").then((x) => (D.bundleIssues = x)).catch(() => (D.partial = true, D.bundleIssues = [])), /* U104 */
    (suppliers.some((x) => x.order_mode === "bundle") ? Promise.all([restAll("v_mrp_bundle_components?select=supplier_code,root_item_code,root_description&order=root_item_code.asc,component_item_code.asc"), restAll("item_master?select=id,item_code&order=id.asc")]).then(([c, it]) => { D.bundleRoots = c; D.itemIds = new Map(it.map((i) => [String(i.item_code).trim().toUpperCase(), i.id])); }) : Promise.resolve()).catch(() => { D.partial = true; D.bundleRoots = null; }), /* U105 */
    restAll("bundle_item_policy?select=supplier_id,item_id,moq_qty,pcs_per_bale,item:item_master(item_code,item_name)&order=supplier_id.asc,item_id.asc").then((x) => (D.bundlePol = x)).catch(() => (D.partial = true, D.bundlePol = null)), /* Louis 2026-12-27: MOQ + sets per bale for bundle suppliers */
    rest("v_mrp_data_issues?select=*&limit=200").then((x) => (D.issues = x)).catch(() => (D.partial = true, D.issues = [])),
    rest("forecast_version?select=id,version_name,status,start_month,end_month,algorithm_key,created_at,approved_at&order=created_at.desc&limit=30").then((x) => (D.versions = x)).catch(() => (D.partial = true, D.versions = [])),
  ];
  if (D.run) {
    const rid = D.run.id;
    jobs.push(
      // U292 (speed): only the overview chart reads these rows here (open POs per month); the MRP grid has its own slim copy (lib/mrpFlow).
      // Was: every column + embedded item and supplier for all ~17,600 rows. Now: 4 columns, rows with receipts only.
      restAll(`mrp_item_month?select=item_id,supplier_id,month,scheduled_receipts&mrp_run_id=eq.${rid}&scheduled_receipts=gt.0&order=month.asc,id.asc`).then((x) => (D.months = x)),
      restAll(`mrp_alert?select=*,item:item_master(item_code),supplier:suppliers(supplier_code,supplier_name)&mrp_run_id=eq.${rid}&is_resolved=eq.false&order=severity.asc,id.asc`).then((x) => (D.alerts = x)),
    );
  }
  if (D.cycle) {
    jobs.push(rest(`supplier_order_plan?select=*,supplier:suppliers(id,supplier_code,supplier_name,lead_time_days,container_cbm)&planning_cycle_id=eq.${D.cycle.id}&status=in.(draft,locked,sent)&order=revision.desc`).then(async (plans) => {
      const latest = new Map();
      for (const p of plans) if (!latest.has(p.supplier_id)) latest.set(p.supplier_id, p);
      D.plans = [...latest.values()];
      if (D.plans.length) {
        const ids = D.plans.map((p) => p.id).join(",");
        // U292: Agent 2's view keeps only lines of active parts; the table is the fallback until it is live
        const q = (t) => `${t}?select=*,item:item_master(item_code,item_name,part_group)&plan_id=in.(${ids})&order=month.asc,id.asc`;
        const lines = await restAll(q("v_supplier_plan_line_active")).catch((e) => (isMissing(e) ? restAll(q("supplier_order_plan_line")) : Promise.reject(e)));
        for (const p of D.plans) p.lines = lines.filter((l) => l.plan_id === p.id);
      }
    }));
  }
  await Promise.all(jobs);
  D.items = groupItems(D.months);
  return D;
}

function groupItems(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = r.item_id;
    if (!m.has(k)) m.set(k, { itemId: k, itemCode: r.item?.item_code || "?", name: r.item?.item_name || "", supplierId: r.supplier_id, supplier: r.supplier, months: [] });
    m.get(k).months.push(r);
  }
  return [...m.values()].sort((a, b) => (a.supplier?.supplier_name || "~").localeCompare(b.supplier?.supplier_name || "~") || cmpBySize({ code: a.itemCode, name: a.name }, { code: b.itemCode, name: b.name }));
}

/* Per supplier plan: month list with zone and order-by date. Uses plan.months (engine output) when
 * present, else derives from lines + supplier lead time + need_day. */
function planMonths(p) {
  const needDay = D().cycle?.need_day || D().settings?.need_day || 7;
  const lt = Number(p.supplier?.lead_time_days) || 0;
  const fromJson = Array.isArray(p.months) ? p.months.map((m) => ({
    month: ym(m.month), zone: m.zone, needDate: iso(m.needDate || m.need_date), arrivalDate: iso(m.arrivalDate || m.arrival_date || m.needDate || m.need_date), orderByDate: iso(m.orderByDate || m.order_by_date),
  })).filter((m) => m.month) : [];
  if (fromJson.length) return fromJson.filter((m) => m.zone !== "locked");
  const seen = new Map();
  for (const l of p.lines || []) if (!seen.has(ym(l.month))) seen.set(ym(l.month), l.zone);
  return [...seen.entries()].filter(([, z]) => z !== "locked").sort().map(([month, zone]) => {
    const need = `${month}-${String(needDay).padStart(2, "0")}`;
    return { month, zone, needDate: need, arrivalDate: need, orderByDate: addDays(need, -lt) };
  });
}
const firmOf = (p) => planMonths(p).find((m) => m.zone === "firm") || null;
const qtyOf = (l) => num(l.final_qty) ?? num(l.proposed_qty) ?? 0;
/* Louis 2026-12-27 (engine 0.6.0): bundle-mode suppliers (Havas) order per mattress; line.components = [{itemCode, qtyPer}] parts per 1 unit */
const compsOf = (cells) => { for (const c of Object.values(cells)) { const x = c && c.components; if (Array.isArray(x) && x.length) return x; } return []; };
const compQty = (c, per) => qtyOf(c) * (Number(per) || 0); /* U93: exact per set row; round up only the part total */
const nDec = (x, d) => (Number(x) || 0).toLocaleString("en-US", { maximumFractionDigits: d });
/* engine 0.7.0: bundle lines carry packing {pcsPerBale, baleWidthMm, balesPerContainer, moqDefaulted} */
const packOf = (cells) => { for (const c of Object.values(cells)) if (c && c.packing) return c.packing; return null; };
const balesOf = (c) => { const k = Number(c?.packing?.pcsPerBale) || 0, q = qtyOf(c); return k > 0 && q > 0 ? Math.ceil(q / k - 1e-9) : 0; };
/* bales + 40HC per month: engine totals when stored, else from the lines */
function bundleTotals(p, months) {
  /* U100: from the lines (edited qty) whenever they carry packing; stored engine totals only when no line has packing.
     Same rule as the engine: an ordered line without pcsPerBale or balesPerContainer is "missing" and left out;
     null = ordered but nothing computable, 0 = nothing ordered. */
  const lines = (p.lines || []).filter((l) => l.components), hasPack = lines.some((l) => l.packing);
  const eng = p.totals, pick = (m) => (Array.isArray(eng) ? eng.find((t) => ym(t.month) === m) : eng && typeof eng === "object" ? eng[m] : null);
  return months.map((mo) => {
    const t = hasPack ? null : pick(mo.month);
    if (t && "bales" in t) return { month: mo.month, bales: t.bales == null ? null : Number(t.bales) || 0, cont: t.containers == null ? null : Number(t.containers) || 0, missing: Number(t.linesWithoutPacking) || 0 };
    let bales = 0, cont = 0, missing = 0, ordered = 0;
    for (const l of lines.filter((l) => ym(l.month) === mo.month)) { if (!(qtyOf(l) > 0)) continue; ordered++; const b = balesOf(l), bc = Number(l.packing?.balesPerContainer) || 0; if (!b || !(bc > 0)) { missing++; continue; } bales += b; cont += b / bc; }
    return ordered && missing === ordered ? { month: mo.month, bales: null, cont: null, missing } : { month: mo.month, bales, cont, missing };
  });
}
/* total per part and month over all sets, rounded up once */
function partTotals(items, months) {
  const m = new Map();
  for (const { cells } of items) for (const k of compsOf(cells)) { const r = m.get(k.itemCode) || m.set(k.itemCode, { code: k.itemCode, q: {} }).get(k.itemCode); for (const mo of months) { const c = cells[mo.month]; if (c) r.q[mo.month] = (r.q[mo.month] || 0) + compQty(c, k.qtyPer); } }
  return [...m.values()].sort(cmpBySize).map((r) => ({ code: r.code, q: Object.fromEntries(months.map((mo) => [mo.month, Math.ceil((r.q[mo.month] || 0) - 1e-9)])) }));
}
function planTotals(p) {
  const cont = Number(p.supplier?.container_cbm) || 68;
  return planMonths(p).map((m) => {
    let q = 0, cbm = 0, val = 0;
    for (const l of (p.lines || []).filter((l) => ym(l.month) === m.month)) { const v = qtyOf(l); q += v; cbm += v * (Number(l.unit_cbm) || 0); val += v * (Number(l.unit_cost) || 0); }
    return { month: m.month, zone: m.zone, qty: q, cbm, cont: cbm / cont, val };
  });
}
function deadline(p) {
  const f = firmOf(p);
  if (p.status === "sent") return { k: "sent", txt: `Đã gửi ${dm(p.sent_at)}`, cls: "green", ico: "check" };
  if (!f) return { k: "none", txt: "Không có PO kỳ này", cls: "gray", ico: "clock" };
  const left = dnum(f.orderByDate) - dnum(todayLocal());
  if (left < 0) return { k: "over", left, txt: V(`Quá hạn ${-left} ngày`, `${-left} days overdue`), cls: "red", ico: "alert" };
  if (left === 0) return { k: "soon", left, txt: "Hạn hôm nay", cls: "amber", ico: "clock" };
  if (left <= 2) return { k: "soon", left, txt: V(`Còn ${left} ngày`, `${left} days left`), cls: "amber", ico: "clock" };
  return { k: "ok", left, txt: V(`Còn ${left} ngày`, `${left} days left`), cls: "", ico: "clock" };
}
const stLabel = (s) => ({ draft: "Nháp", locked: "Đã chốt", sent: "Đã gửi NCC" }[s] || s);
const D = () => S.data.plan;
const supColor = (id) => { const i = D().suppliers.findIndex((s) => s.id === id); return SUPCOL[(i < 0 ? 0 : i) % SUPCOL.length]; };

/* ------------------------------------------------------------------ shell */
const TITLES = { "tong-quan": "Tổng quan cung ứng", "chay-mrp": "Chạy MRP", "ke-hoach-ncc": "Kế hoạch đặt hàng NCC", "lead-time": "Lead time & chính sách NCC", forecast: "Forecast", "nap-du-lieu": "Nạp dữ liệu MRP" };

const roleVi = (r) => ({ admin: "Quản trị hệ thống", supply_admin: "Quản trị cung ứng", planner: "Nhân viên kế hoạch", sales_admin: "Quản trị bán hàng", sales_user: "Nhân viên bán hàng", viewer: "Người xem" }[r] || r);

function renderRail() {
  const r = $("rail");
  if (!S.data?.plan?.installed || !D().plans.length) { r.style.display = "none"; return; }
  const over = D().plans.filter((p) => deadline(p).k === "over"), soon = D().plans.filter((p) => deadline(p).k === "soon");
  r.style.display = "flex";
  const set = (bg, bd, fg, html) => { r.style.background = bg; r.style.borderColor = bd; r.style.color = fg; r.innerHTML = html; };
  if (over.length) set("#fdecec", "#f0caca", "#8a1c1c", `${ic("alert")}<span><b>Quá hạn đặt PO:</b> ${over.map((p) => `${esc(p.supplier?.supplier_name)} (${V("hạn", "due")} ${dm(firmOf(p).orderByDate)})`).join(", ")}. Hàng có thể về trễ ngày cần.</span>`);
  else if (soon.length) set("#fff3de", "#ead3ae", "#7a4a00", `${ic("clock")}<span><b>Sắp đến hạn PO:</b> ${soon.map((p) => `${esc(p.supplier?.supplier_name)} ${deadline(p).txt.toLowerCase()} (${V("hạn", "due")} ${dm(firmOf(p).orderByDate)})`).join(" · ")}</span>`);
  else if (D().plans.every((p) => p.status === "sent")) set("#e8f4ec", "#c1dfca", "#1f5a35", `${ic("check")}<span>Đã gửi PO kỳ này cho tất cả nhà cung cấp.</span>`);
  else r.style.display = "none";
}

/* Freshness strip shown on every screen */
function freshStrip() {
  const F = S.data.fresh;
  const cell = (label, date, extra, none) => {
    const a = ageDays(date);
    const cls = !date ? "none" : a > 45 ? "old" : "";
    return `<div class="${cls}"><small>${label}</small><b>${date ? dmy(date) : "Chưa có"}</b><span>${date ? (a > 45 ? `${a} ngày trước · cần cập nhật` : extra) : none}</span></div>`;
  };
  return `<section class="fresh" aria-label="Dữ liệu cập nhật đến">
    ${cell(F.sales && !F.sales.data_through_date ? "Bán hàng (ngày nhập file)" : "Bán hàng đến", F.sales?.data_through_date || iso(F.sales?.imported_at), F.sales ? `${n0(F.sales.row_count)} dòng` : "", "Chưa nhập file bán hàng")}
    ${cell("Part master", iso(F.parts?.imported_at), F.parts ? `${n0(F.parts.active_row_count || F.parts.row_count)} mã` : "", "Chưa nhập Part")}
    ${cell("BOM", iso(F.bom?.imported_at), F.bom ? `${n0(F.bom.bom_count)} BOM` : "", "Chưa nhập BOM")}
    ${cell(F.po && !F.po.data_through_date ? "PO (ngày nhập file)" : "PO đang mở", F.po?.data_through_date || iso(F.po?.imported_at), F.po ? `${n0(F.po.po_count)} PO` : "", "Chưa nhập PO")}
    ${cell("Tồn kho", F.inv ? (F.inv.snapshot_date || F.inv.data_through_date || iso(F.inv.imported_at)) : null, F.inv ? "Bản nhập gần nhất" : "", "Chưa nhập tồn kho")}
    <div class="${F.suppliers ? "" : "none"}"><small>Nhà cung cấp</small><b>${F.suppliers ? n0(F.suppliers) + " NCC" : "Chưa có"}</b><span>${F.suppliers ? "Đang hoạt động" : "Chưa khai báo NCC"}</span></div>
  </section>`;
}

function emptyInstall() {
  return `<section class="empty-state"><h3>Chưa có dữ liệu hoạch định cung ứng</h3>
    <p>Phần cơ sở dữ liệu cho hoạch định (nhà cung cấp, lead time, kết quả MRP, kế hoạch đặt hàng) chưa được cài trên Supabase. Dữ liệu bán hàng, Part, BOM và PO ở trên đã có sẵn và sẽ được dùng ngay khi cài xong.</p>
    <ol><li>Cài các bảng hoạch định cung ứng trên Supabase.</li><li>Khai báo nhà cung cấp và lead time (ví dụ Havas 90 ngày).</li><li>Nhập tồn kho hiện tại.</li><li>Chạy MRP: app tự tính tháng đặt PO và hạn đặt cho từng NCC.</li></ol></section>`;
}
function emptyRun() {
  const L = D().lastRun;
  return `<section class="empty-state"><h3>Chưa có kết quả MRP</h3>
    <p>${L && L.status === "failed" ? V(`Lần chạy gần nhất (${dmy(L.created_at)}) bị lỗi: ${esc(L.error_message || "không rõ")}.`, `The last run (${dmy(L.created_at)}) failed: ${esc(L.error_message || "unknown")}.`) : V("Chưa có lần chạy MRP nào hoàn tất.", "No MRP run has finished yet.")} ${V(`Vào màn <a href="#chay-mrp">Chạy MRP</a> để chạy kỳ đầu tiên.`, `Go to <a href="#chay-mrp">Run MRP</a> to run the first cycle.`)}</p>
    ${issuesList()}</section>`;
}
function issuesList() {
  const I = D().issues || [];
  if (!I.length) return "";
  const by = {};
  for (const i of I) (by[i.message] ||= []).push(i.entity_code || i.entity_id || "");
  return `<p><b>Cần bổ sung trước khi chạy:</b></p><ol>${Object.entries(by).map(([m, l]) => `<li>${esc(m)}: ${l.length} (${esc(l.slice(0, 4).join(", "))}${l.length > 4 ? ", …" : ""})</li>`).join("")}</ol>`;
}

/* ------------------------------------------------------------------ views */
function vOverview() {
  const P = D();
  const fresh = freshStrip();
  if (!P.installed) return hero("TRUNG TÂM HOẠCH ĐỊNH", "Hoạch định cung ứng chưa có dữ liệu", "Màn hình này tự tải dữ liệu từ Supabase mỗi khi mở. Dưới đây là mức cập nhật của từng nguồn dữ liệu.") + fresh + emptyInstall();
  if (!P.run && !P.plans.length) return hero("TRUNG TÂM HOẠCH ĐỊNH", "Chưa có kỳ hoạch định nào", "Khai báo lead time cho nhà cung cấp rồi chạy MRP để có hạn đặt PO.") + fresh + emptyRun();
  const ps = P.plans;
  const firmT = ps.map((p) => planTotals(p).find((t) => t.zone === "firm") || { qty: 0, val: 0 });
  const firmVal = firmT.reduce((a, t) => a + t.val, 0), firmQty = firmT.reduce((a, t) => a + t.qty, 0);
  const open = ps.filter((p) => deadline(p).k !== "sent" && firmOf(p)).sort((a, b) => firmOf(a).orderByDate.localeCompare(firmOf(b).orderByDate));
  const over = ps.filter((p) => deadline(p).k === "over").length, sent = ps.filter((p) => p.status === "sent").length;
  const hi = P.alerts.filter((a) => a.type === "expedite" && a.severity === "high").length, lo = P.alerts.filter((a) => a.type === "expedite" && a.severity === "low").length; /* U89: stock-out = expedite high, below SS = expedite low (medium = PO overdue) */
  const title = over ? `${over} nhà cung cấp đã quá hạn đặt PO` : open.length ? `${open.length} nhà cung cấp còn phải đặt PO, hạn chót ${dm(open[open.length - 1] && firmOf(open[open.length - 1]).orderByDate)}` : ps.length ? `Đã gửi PO cho cả ${ps.length} nhà cung cấp` : "Chưa có kế hoạch đặt hàng cho kỳ này";
  const kpis = [
    ["blue", "PO kỳ này", firmVal ? usd(firmVal) : n0(firmQty) + " sp", `${n0(firmQty)} sp · ${ps.length} NCC`],
    ["amber", "Hạn PO gần nhất", open[0] ? dm(firmOf(open[0]).orderByDate) : "—", open[0] ? `${esc(open[0].supplier?.supplier_name)} · ${deadline(open[0]).txt.toLowerCase()}` : "Không còn PO chờ gửi"],
    [over ? "red" : "teal", "PO đã gửi NCC", `${sent}/${ps.length}`, over ? `${over} NCC quá hạn` : "Không có NCC quá hạn"],
    ["red", "Mã sắp hết hàng", `${hi} mã`, "Hết hàng trước khi kịp đặt mới"],
    ["", "Mã dưới tồn an toàn", `${lo} mã`, "Chưa hết hàng, theo dõi"],
  ];
  const c = P.cycle;
  return `<section class="hero"><div><span>KỲ ĐẶT HÀNG ${c ? mlab(c.cycle_month).replace("T", "") : ""} · CHẠY MRP NGÀY ${dmy(P.run?.run_date || c?.run_date)}</span><h2>${esc(title)}</h2><p title="Hạn đặt PO = ngày ${c?.need_day || 7} của tháng nhận hàng trừ lead time của NCC. Mỗi NCC nhận một file: PO cho tháng gần nhất còn kịp đặt, cộng forecast các tháng sau.">Hạn đặt PO = ngày ${c?.need_day || 7} của tháng nhận hàng trừ lead time của NCC. Mỗi NCC nhận một file: PO cho tháng gần nhất còn kịp đặt, cộng forecast các tháng sau.</p></div>
    <div class="meta"><div><small>Ngày chạy</small><b>${dmy(P.run?.run_date || c?.run_date)}</b></div><div><small>Ngày hàng về</small><b>Ngày ${c?.need_day || 7}</b></div><div><small>Cập nhật</small><b>${dmy(P.run?.completed_at || P.run?.created_at)}</b></div></div></section>
  ${fresh}
  <div class="kpi-grid">${kpis.map((k) => `<div class="kpi ${k[0]}"><span>${k[1]}</span><strong>${k[2]}</strong><small>${k[3]}</small></div>`).join("")}</div>
  <div class="grid-2"><section class="panel"><div class="panel-head"><div><h2>Hạn đặt PO theo nhà cung cấp</h2><p>Thanh: từ ngày đặt PO tới ngày hàng về kho. Vạch đỏ là hôm nay.</p></div><div class="legend"><span><i style="background:#f6c77d"></i>Lead time của PO kỳ này</span><span><i style="background:#c73737;width:3px"></i>Hôm nay</span></div></div>
    <div class="deadlines">${ps.length ? ps.map(dlRow).join("") : `<p class="note">Chưa có kế hoạch NCC cho kỳ này.</p>`}</div></section>
  <section class="panel rule"><div class="panel-head"><div><h2>Cách app chọn tháng đặt PO</h2><p>Áp dụng như nhau cho mọi nhà cung cấp</p></div></div><ol><li>Hạn đặt của tháng M = <b>ngày ${c?.need_day || 7} tháng M − lead time</b>.</li><li>Tháng có hạn đặt <b>đã qua</b> → khoá, chỉ theo dõi PO đang về.</li><li>Tháng đầu tiên có hạn đặt <b>trước kỳ sau</b> (${c?.cycle_days || 30} ngày) → <b>PO</b>.</li><li>Các tháng sau → <b>forecast</b> gửi kèm để NCC chuẩn bị.</li></ol>
    <div class="ex"><span>Kỳ này</span><br>${ps.map((p) => { const f = firmOf(p); return `${esc(p.supplier?.supplier_name)} (LT ${days(p.supplier?.lead_time_days)}): ${f ? `PO <b>${mlabL(f.month)}</b>, ${V("hạn", "due")} ${dmy(f.orderByDate)}` : V("không có PO", "no PO")}`; }).join("<br>") || "—"}</div></section></div>
  <div class="grid-2"><section class="panel"><div class="panel-head"><div><h2>Hàng dự kiến về kho theo tháng</h2><p>Số lượng. Đặc: PO kỳ này. Gạch chéo: forecast gửi NCC. Xám: PO đã đặt đang về.</p></div><div class="legend" id="lg1"></div></div><svg class="chart" id="ch1" role="img" aria-label="Biểu đồ cột chồng số lượng hàng về theo tháng và nhà cung cấp"></svg></section>
  <section class="panel"><div class="panel-head"><div><h2>Cảnh báo từ MRP</h2><p>${P.alerts.length} cảnh báo chưa xử lý</p></div></div><div class="alerts">${P.alerts.length ? [...P.alerts].sort((a, b) => (a.severity === "high" ? 0 : 1) - (b.severity === "high" ? 0 : 1)).map((a) => `<div class="alert ${esc(a.severity)}">${ic("alert")}<div><b>${a.type === "expedite" ? (a.severity === "high" ? "Sắp hết hàng" : a.severity === "medium" ? V("PO quá ngày về", "PO overdue") : "Dưới tồn an toàn") : a.type === "excess" ? "Tồn dư" : a.type === "missing_bom" ? V("Chưa có BOM", "No BOM") : a.type === "supplier_needs_selection" ? V("Chưa chọn NCC chính", "Supplier not chosen") : a.type === "bom_needs_selection" ? V("Chưa chọn BOM", "BOM not chosen") : a.type === "missing_lead_time" ? "Thiếu lead time" : "Thiếu chính sách NCC"} · ${esc(a.supplier?.supplier_name || "")}</b>${esc(alertText(a.message))}</div></div>`).join("") : `<p class="note">Không có cảnh báo.</p>`}</div></section></div>`;
}
function hero(eyebrow, title, desc) { return `<section class="hero"><div><span>${eyebrow}</span><h2>${esc(title)}</h2><p title="${esc(desc)}">${esc(desc)}</p></div></section>`; }
function dlRow(p) {
  const f = firmOf(p), st = deadline(p);
  if (!f) return `<div class="dl"><div><h3>${esc(p.supplier?.supplier_name)}</h3><small>Lead time ${days(p.supplier?.lead_time_days)} · ${V("không có PO kỳ này", "no PO this cycle")}</small></div><div></div><div class="dl-act"><a class="secondary" style="text-decoration:none" href="#ke-hoach-ncc" data-sup="${esc(p.supplier_id)}">Mở kế hoạch</a></div></div>`;
  const t0 = dnum(todayLocal()) - 15, t1 = Math.max(dnum(f.arrivalDate) + 10, t0 + 60), pct = (d) => Math.max(0, Math.min(100, ((dnum(d) - t0) / (t1 - t0)) * 100)) || 0;
  const a = pct(f.orderByDate), b = pct(f.arrivalDate), td = pct(todayLocal());
  return `<div class="dl ${st.k}"><div><h3>${esc(p.supplier?.supplier_name)}</h3><small>Lead time ${days(esc(p.supplier?.lead_time_days))} · PO ${mlabL(f.month)}</small><small>${(p.lines || []).filter((l) => ym(l.month) === f.month && qtyOf(l) > 0).length} mã · ${stLabel(p.status)}</small></div>
    <div class="track"><div class="bar" style="left:0;right:0"></div><div class="bar firm" style="left:${a}%;width:${Math.max(1, b - a)}%"></div><div class="tick" style="left:${a}%"></div><span class="lbl" style="left:${Math.max(a, 8)}%">Hạn đặt ${dm(f.orderByDate)}</span><span class="lbl b" style="left:${Math.min(b, 90)}%">Về kho ${dm(f.arrivalDate)}</span><div class="tick today" style="left:${td}%"></div></div>
    <div class="dl-act"><span class="pill ${st.cls}">${ic(st.ico)}${st.txt}</span><a class="secondary" style="text-decoration:none" href="#ke-hoach-ncc" data-sup="${esc(p.supplier_id)}">Mở kế hoạch</a></div></div>`;
}
function drawOverviewChart() {
  const svg = $("ch1"); if (!svg) return;
  const P = D();
  // U296: months from the plans as well; receipts (only rows with receipts are read) are a lookup
  const months = [...new Set([...P.months.map((r) => ym(r.month)), ...P.plans.flatMap((p) => planTotals(p).map((t) => t.month))].filter(Boolean))].sort();
  if (!months.length) { svg.outerHTML = `<p class="note">Chưa có dữ liệu theo tháng.</p>`; return; }
  const sups = P.plans.map((p) => p.supplier_id);
  const rows = months.map((m) => {
    const open = P.months.filter((r) => ym(r.month) === m).reduce((a, r) => a + (Number(r.scheduled_receipts) || 0), 0);
    const segs = P.plans.map((p) => { const t = planTotals(p).find((t) => t.month === m); return { id: p.supplier_id, name: p.supplier?.supplier_name, val: t ? t.qty : 0, zone: t ? t.zone : null }; });
    return { m, open, segs, total: open + segs.reduce((a, s) => a + s.val, 0) };
  });
  $("lg1").innerHTML = P.plans.map((p) => `<span><i style="background:${supColor(p.supplier_id)}"></i>${esc(p.supplier?.supplier_name)}</span>`).join("") + `<span><i style="background:${OPENCOL}"></i>PO đang về</span>`;
  const draw = () => {
    const W = svg.clientWidth || 600, H = 280, pl = 48, pr = 8, pt = 10, pb = 26, iw = W - pl - pr, ih = H - pt - pb;
    const max = Math.max(1, ...rows.map((r) => r.total)) * 1.08, step = niceStep(max / 4), bw = Math.min(34, (iw / months.length) * 0.62);
    let g = `<defs>${sups.map((id) => `<pattern id="h-${esc(id)}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="${supColor(id)}" fill-opacity=".22"/><rect width="2.5" height="6" fill="${supColor(id)}"/></pattern>`).join("")}</defs>`;
    for (let v = 0; v <= max; v += step) { const y = pt + ih - (v / max) * ih; g += `<line x1="${pl}" x2="${W - pr}" y1="${y}" y2="${y}" stroke="#edf1f4"/><text x="${pl - 6}" y="${y + 3}" text-anchor="end">${n0(v)}</text>`; }
    rows.forEach((r, i) => {
      const cx = pl + (iw * (i + 0.5)) / months.length, x = cx - bw / 2; let y = pt + ih;
      const parts = [{ c: OPENCOL, v: r.open, l: V("PO đang về", "Open POs") }].concat(r.segs.map((s) => ({ c: s.zone === "firm" ? supColor(s.id) : `url(#h-${esc(s.id)})`, v: s.val, l: `${s.name || ""} · ${s.zone === "firm" ? V("PO kỳ này", "PO this cycle") : "forecast"}` })));
      parts.forEach((p, k) => { if (p.v <= 0) return; const h = (p.v / max) * ih; y -= h; const top = parts.slice(k + 1).every((q) => q.v <= 0);
        g += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(0, h - 2)}" rx="${top ? 3 : 0}" fill="${p.c}" data-t="${esc(mlabL(r.m))}|${esc(p.l)}|${n0(p.v)}|${n0(r.total)}"/>`; });
      if (i % (W < 520 ? 2 : 1) === 0) g += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${mlab(r.m)}</text>`;
    });
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = g;
  };
  draw(); const ro = new ResizeObserver(draw); ro.observe(svg);
}

/* Safety-stock defaults (old app's MRP: service level, forecast error, lead-time deviation). Stored in planning_settings,
   used by the MRP run for every item without its own setting (migration 20261227090000_safety_stock_defaults). */
const SERVICE = [[1.28, "90%"], [1.65, "95%"], [1.96, "97,5%"], [2.33, "99%"]];
function ssPanel(P) {
  const st = P.settings || {};
  if (!("default_service_z" in st)) return `<div class="note">Cài đặt tồn an toàn (mức phục vụ, sai số forecast, độ lệch lead time) cần bản cập nhật cơ sở dữ liệu chưa được áp dụng.</div>`;
  const dis = can.approve() ? "" : " disabled", on = st.default_safety_stock_method === "statistical";
  const z = Number(st.default_service_z);
  return `<div class="panel-head" style="margin-top:14px"><div><h2>Tồn an toàn</h2><p>Áp dụng cho mọi mã chưa có tồn an toàn riêng. Tồn an toàn = z × √(σ² × LT/30 + (nhu cầu ngày × độ lệch LT)²). σ lấy từ sai số backtest của forecast; mã không có backtest dùng Sai số forecast %. Chạy lại MRP sau khi đổi.</p></div></div>
    <div class="form-grid"><label>Cách tính<select id="ss-method"${dis}><option value="statistical"${on ? " selected" : ""}>Theo mức phục vụ</option><option value=""${on ? "" : " selected"}>Không giữ tồn an toàn</option></select></label>
    <label>Mức phục vụ<select id="ss-z"${dis}>${SERVICE.map(([v, l]) => `<option value="${v}"${Math.abs(v - z) < 1e-6 ? " selected" : ""}>${l} · z ${v}</option>`).join("")}${SERVICE.some(([v]) => Math.abs(v - z) < 1e-6) ? "" : `<option value="${z}" selected>z ${z}</option>`}</select></label>
    <label>Sai số forecast %<input type="number" id="ss-err" min="0" max="100" step="1" value="${Number(st.default_forecast_error_pct)}"${dis}></label>
    <label>Độ lệch lead time (ngày)<input type="number" id="ss-sigma" min="0" max="90" step="1" value="${Number(st.default_lead_time_sigma_days)}"${dis}></label></div>
    ${can.approve() ? "" : `<p class="muted">Chỉ quản trị hoặc quản trị cung ứng sửa được.</p>`}`;
}
function vMrp() {
  const P = D(), fresh = freshStrip();
  const runPanel = `<section class="panel"><div class="panel-head"><div><h2>Chạy MRP</h2><p>Sales thực tế chốt ngày 4 → đề xuất chạy ngày 5 hằng tháng. Lần chạy gần nhất: ${P.lastRun ? `${dmy(P.lastRun.created_at)} · ${esc(P.lastRun.status)}` : "chưa có"}.</p></div>
    ${can.edit() ? `<button class="primary" id="runBtn">${ic("play")}Chạy MRP</button>` : ""}</div>
    <div class="form-grid"><label>Ngày chạy<input type="date" id="f-run" value="${todayLocal()}"${can.edit() ? "" : " disabled"}></label><label>Ngày hàng cần về kho<input value="${isEn() ? "Day" : "Ngày"} ${P.settings?.need_day || 7}" readonly></label><label>Tầm nhìn<input value="${P.settings?.horizon_months || 13} ${isEn() ? "months" : "tháng"}" readonly></label><label>Chu kỳ đặt hàng<input value="${P.settings?.order_cycle_days || 30} ${isEn() ? "days" : "ngày"}" readonly></label><label>Nhu cầu<input value="${P.settings?.demand_rule === "sum" ? (isEn() ? "forecast + orders" : "forecast + đơn hàng") : isEn() ? "max(forecast, orders)" : "max(forecast, đơn hàng)"}" readonly></label><label>Nhà cung cấp<input value="${P.suppliers.length} NCC" readonly></label></div>
    ${ssPanel(P)}
    ${issuesList() ? `<div class="note">${issuesList()}</div>` : ""}</section>`;
  if (!P.installed) return hero("CHẠY MRP", "Chưa thể chạy MRP", "Cần cài phần cơ sở dữ liệu hoạch định cung ứng trước.") + fresh + emptyInstall();
  if (!P.run) return hero("CHẠY MRP", "Chưa có kết quả MRP", "Chạy MRP để tính lượng cần nhận theo từng mã và tháng.") + fresh + runPanel;
  const months = [...new Set(P.months.map((r) => ym(r.month)))].sort();
  if (!S.item || !P.items.some((i) => i.itemId === S.item)) S.item = (P.items.find((i) => P.alerts.some((a) => a.item_id === i.itemId && a.severity === "high")) || P.items[0] || {}).itemId;
  const groups = new Map();
  for (const it of P.items) { const k = it.supplierId || "none"; if (!groups.has(k)) groups.set(k, { sup: it.supplier, items: [] }); groups.get(k).items.push(it); }
  return `<section class="hero"><div><span>CHẠY MRP · ${dmy(P.run.run_date || P.run.created_at)}</span><h2>Nhu cầu, tồn dự kiến và lượng cần nhận theo từng mã</h2><p>Nhu cầu = max(forecast, đơn đã nhận). Trừ tồn hiện có và PO đang về, giữ tồn an toàn, làm tròn theo MOQ và bội số. Ô vàng là tháng đặt PO kỳ này của từng NCC.</p></div><div class="meta"><div><small>Mã hàng</small><b>${n0(P.items.length)}</b></div><div><small>Tầm nhìn</small><b>${months.length} tháng</b></div><div><small>Hoàn tất</small><b>${dmy(P.run.completed_at || P.run.created_at)}</b></div></div></section>
  ${fresh}${runPanel}
  <section class="panel"><div class="panel-head"><div><h2>Lượng cần nhận theo tháng</h2><p>Số trong ô = lượng đề xuất nhận về kho tháng đó. Bấm một dòng để xem chi tiết.</p></div><div class="legend"><span><i class="z-locked"></i>Đã khoá</span><span><i class="z-firm"></i>PO kỳ này</span><span><i class="z-reference"></i>Forecast</span><span style="color:#a32020;font-weight:700">Đỏ = thiếu hàng</span></div></div>
  <div class="table-wrap" style="max-height:560px"><table><thead><tr><th>Mã hàng</th><th class="num">LT</th><th class="num">Tồn AT</th>${months.map((m) => `<th class="num">${mlab(m)}</th>`).join("")}</tr></thead><tbody>
  ${[...groups.values()].map((g) => `<tr class="grp"><td colspan="${3 + months.length}">${esc(g.sup?.supplier_name || "Chưa gán NCC")}${g.sup ? ` · LT ${days(esc(g.sup.lead_time_days))}` : ""}</td></tr>` + g.items.map((it) => {
    const byM = Object.fromEntries(it.months.map((r) => [ym(r.month), r]));
    return `<tr class="click${it.itemId === S.item ? " sel" : ""}" data-item="${esc(it.itemId)}" tabindex="0"><td>${esc(it.itemCode)}</td><td class="num">${esc(it.supplier?.lead_time_days ?? "")}</td><td class="num">${n0(it.months[0]?.safety_stock)}</td>${months.map((m) => { const r = byM[m]; if (!r) return "<td></td>"; const sh = Number(r.shortage) > 0; return `<td class="num c-${esc(r.zone)}${sh ? " c-short" : ""}">${sh ? "−" + n0(r.shortage) : Number(r.planned_receipt) ? n0(r.planned_receipt) : '<span class="muted">·</span>'}</td>`; }).join("")}</tr>`;
  }).join("")).join("")}</tbody></table></div></section>
  <section class="panel" id="detail"></section>`;
}
function renderDetail() {
  const it = D().items.find((i) => i.itemId === S.item), el = $("detail"); if (!it || !el) return;
  const ms = it.months;
  el.innerHTML = `<div class="panel-head"><div><h2>${esc(it.itemCode)}</h2><p>${esc(it.name)} · ${esc(it.supplier?.supplier_name || "chưa gán NCC")} · LT ${days(esc(it.supplier?.lead_time_days ?? "?"))} · ${V("tồn an toàn", "safety stock")} ${n0(ms[0]?.safety_stock)}</p></div><div class="legend"><span><i style="background:#163e6c;height:3px"></i>Tồn cuối tháng</span><span><i style="background:#d97706;height:3px"></i>Tồn an toàn</span><span><i style="background:${OPENCOL}"></i>PO đang về</span><span><i style="background:#2f6da1"></i>Đề xuất nhận</span></div></div>
  <svg class="chart" id="ch2" role="img" aria-label="Biểu đồ tồn dự kiến theo tháng"></svg>
  <div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Tháng</th><th>Vùng</th><th>Hạn đặt</th><th class="num">Forecast</th><th class="num">Đơn hàng</th><th class="num">Nhu cầu</th><th class="num">PO đang về</th><th class="num">Cần thêm</th><th class="num">Đề xuất nhận</th><th class="num">Tồn cuối</th><th class="num">Kỳ trước gửi</th></tr></thead><tbody>
  ${ms.map((m) => `<tr><td>${mlabL(m.month)}</td><td><span class="zone z-${esc(m.zone)}"></span>${{ locked: "Khoá", firm: "PO kỳ này", reference: "Forecast" }[m.zone] || esc(m.zone)}</td><td>${dmy(m.order_by_date)}</td><td class="num">${n0(m.forecast_qty)}</td><td class="num">${n0(m.open_sales_qty)}</td><td class="num">${n0(m.gross_demand)}</td><td class="num">${n0(m.scheduled_receipts)}</td><td class="num">${n0(m.net_requirement)}</td><td class="num"><b>${n0(m.planned_receipt)}</b></td><td class="num${Number(m.projected_end) < 0 ? " c-short" : ""}">${n0(m.projected_end)}</td><td class="num">${m.previous_qty == null ? "—" : n0(m.previous_qty)}</td></tr>`).join("")}</tbody></table></div>`;
  const svg = $("ch2");
  const draw = () => {
    const W = svg.clientWidth || 600, H = 280, pl = 44, pr = 10, pt = 12, pb = 26, iw = W - pl - pr, ih = H - pt - pb;
    const v = (m, k) => Number(m[k]) || 0;
    const vals = ms.flatMap((m) => [v(m, "projected_end"), v(m, "safety_stock"), v(m, "scheduled_receipts") + v(m, "planned_receipt")]);
    const max = Math.max(1, ...vals) * 1.1, min = Math.min(0, ...ms.map((m) => v(m, "projected_end"))) * 1.1, rng = max - min || 1;
    const Y = (x) => pt + ih - ((x - min) / rng) * ih, X = (i) => pl + (iw * (i + 0.5)) / ms.length, bw = Math.min(22, (iw / ms.length) * 0.45);
    let g = ""; const step = niceStep(rng / 4);
    for (let t = Math.ceil(min / step) * step; t <= max; t += step) g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(t)}" y2="${Y(t)}" stroke="${t === 0 ? "#9fb3c8" : "#edf1f4"}"/><text x="${pl - 6}" y="${Y(t) + 3}" text-anchor="end">${n0(t)}</text>`;
    ms.forEach((m, i) => {
      const x = X(i) - bw / 2; let y = Y(0);
      const sr = v(m, "scheduled_receipts"), pr2 = v(m, "planned_receipt");
      if (sr > 0) { const h = Y(0) - Y(sr); y -= h; g += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(0, h - 2)}" fill="${OPENCOL}" rx="${pr2 ? 0 : 3}"/>`; }
      if (pr2 > 0) { const h = Y(0) - Y(pr2); y -= h; g += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(0, h - 2)}" fill="#2f6da1" rx="3"/>`; }
      if (m.zone === "firm") g += `<text x="${X(i)}" y="${y - 5}" text-anchor="middle" style="fill:#8a4b00;font-weight:700">PO</text>`;
      if (i % (W < 520 ? 2 : 1) === 0) g += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle">${mlab(m.month)}</text>`;
    });
    const line = (k, c, dash) => `<path d="${ms.map((m, i) => `${i ? "L" : "M"}${X(i)} ${Y(v(m, k))}`).join("")}" fill="none" stroke="${c}" stroke-width="2"${dash ? ' stroke-dasharray="5 4"' : ""}/>`;
    g += line("safety_stock", "#d97706", 1) + line("projected_end", "#163e6c");
    ms.forEach((m, i) => { g += `<circle cx="${X(i)}" cy="${Y(v(m, "projected_end"))}" r="4" fill="${v(m, "projected_end") < 0 ? "#c73737" : "#163e6c"}" stroke="#fff" stroke-width="2"/><rect x="${X(i) - iw / ms.length / 2}" y="${pt}" width="${iw / ms.length}" height="${ih}" fill="transparent" data-t="${esc(mlabL(m.month))}|Tồn cuối ${n0(m.projected_end)} · tồn AT ${n0(m.safety_stock)}|Nhận: PO đang về ${n0(m.scheduled_receipts)}, đề xuất ${n0(m.planned_receipt)}|"/>`; });
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = g;
  };
  draw(); const ro2 = new ResizeObserver(draw); ro2.observe(svg);
}

/* Louis 2026-12-28: PO screen + Excel show only items with a planned qty, sorted by model then size ascending */
function planItems(p) {
  const items = new Map();
  for (const l of p.lines || []) { if (!items.has(l.item_id)) items.set(l.item_id, { l, cells: {} }); items.get(l.item_id).cells[ym(l.month)] = l; }
  const all = [...items.values()], shown = all.filter(({ l, cells }) => S.keepRows.has(String(l.item_id)) || Object.values(cells).some((c) => qtyOf(c) > 0 || Number(c.previous_qty) > 0)); /* U169: a cut to 0 vs last cycle stays visible; U168: a row edited to 0 stays until reload */
  shown.sort((a, b) => cmpBySize({ code: a.l.item?.item_code || "", name: a.l.item?.item_name || a.l.description || "" }, { code: b.l.item?.item_code || "", name: b.l.item?.item_name || b.l.description || "" }));
  return { list: shown, hidden: all.length - shown.length };
}
const planHasOrder = (p) => (p.lines || []).some((l) => qtyOf(l) > 0);
function supSelect(P, cur) {
  const ord = { over: 0, soon: 1, ok: 2, none: 3, sent: 4 };
  const opt = (q) => { const s = deadline(q), n = new Set((q.lines || []).filter((l) => qtyOf(l) > 0).map((l) => l.item_id)).size, mark = s.k === "over" ? "🔴" : s.k === "soon" ? "🟠" : s.k === "sent" ? "🟢" : "⚪";
    return `<option value="${esc(q.supplier_id)}"${q.supplier_id === cur ? " selected" : ""}>${mark} ${esc(q.supplier?.supplier_name || "?")}${n ? ` · ${n} ${V("mã", "items")}` : ""} · ${esc(s.txt)}</option>`; };
  const sorted = [...P.plans].sort((a, b) => (ord[deadline(a).k] ?? 2) - (ord[deadline(b).k] ?? 2) || String(a.supplier?.supplier_name || "").localeCompare(String(b.supplier?.supplier_name || "")));
  const yes = sorted.filter(planHasOrder), no = sorted.filter((q) => !planHasOrder(q));
  return `<select id="poSup" aria-label="${V("Chọn nhà cung cấp", "Choose supplier")}">${yes.length ? `<optgroup label="${V(`Có kế hoạch đặt (${yes.length})`, `With orders (${yes.length})`)}">${yes.map(opt).join("")}</optgroup>` : ""}${no.length ? `<optgroup label="${V(`Không có gì cần đặt (${no.length})`, `Nothing to order (${no.length})`)}">${no.map(opt).join("")}</optgroup>` : ""}</select>`;
}
/* Louis 2026-12-29 14:09: the PO table uses the MRP grid itself (same card, dark month header, item column, group rows,
   blue "to order" cells, amber outline = PO this cycle) instead of its own look. */
const grpOf = (l) => l.item?.part_group || V("Chưa có nhóm", "No group");
const mHd = (m) => (isEn() ? `${monShort(Number(m.slice(5, 7)))} ${m.slice(2, 4)}` : `T${Number(m.slice(5, 7))}/${m.slice(2, 4)}`);
const poHit = (x) => { const q = (S.poQ || "").trim().toUpperCase(); return !q || `${x.l.item?.item_code || ""} ${x.l.item?.item_name || ""} ${x.l.supplier_item_code || ""} ${x.p?.supplier?.supplier_name || ""}`.toUpperCase().includes(q); };
/* one item = 2 rows like MRP ("Số đặt", "Kỳ trước"); sets get a parts detail row */
function poRow(x, months, editable, span) {
  const { l, cells } = x, comps = compsOf(cells), open = comps.length && S.bundles.has(String(l.item_id)), pk = packOf(cells);
  const prev = S.poPrev !== false, nRows = prev ? 2 : 1;
  const zoneOf = (m, c) => (m.zone || c?.zone);
  const info = pk ? `MOQ ${n0(l.moq_qty)}${pk.moqDefaulted ? ` (${V("tạm", "temp")})` : ""} · ${pk.pcsPerBale ? `${n0(pk.pcsPerBale)} ${V("bộ/kiện", "sets/bale")}` : V("chưa có bộ/kiện", "no sets/bale")}` : `MOQ ${n0(l.moq_qty)} · ${V("bội", "mult.")} ${n0(l.order_multiple)}`;
  const item = `<td rowspan="${nRows}" class="mg-item" title="${esc(`${l.item?.item_code || ""}\n${l.item?.item_name || ""}`)}"><div class="mg-itembox">${comps.length ? `<button type="button" class="demand-part-toggle" data-bundle="${esc(l.item_id)}" aria-expanded="${open ? "true" : "false"}" title="${V("Xem linh kiện của bộ", "Show the parts of this set")}">${open ? "▾" : "▸"}<span><strong>${esc(l.item?.item_code)}</strong></span></button>` : `<strong>${esc(l.item?.item_code)}</strong>`}<span class="mg-desc">${esc(l.item?.item_name || l.description || "")}</span><small class="po-meta">${l.supplier_item_code ? `${esc(l.supplier_item_code)} · ` : ""}${info}${comps.length ? ` · ${V("bộ", "set")} ${comps.length} ${V("linh kiện", "parts")}` : ""}</small></div></td>`;
  let tq = 0, tp = 0;
  const qtyCells = months.map((m) => { const c = cells[m.month]; if (!c) return `<td class="mg-locked"></td>`;
    const v = qtyOf(c), firm = zoneOf(m, c) === "firm"; tq += v;
    const mo = Number(c.moq_qty) || 0, mu = Number(c.order_multiple) || 0, bad = v > 0 && ((mo && v < mo) || (mu && v % mu));
    const edited = c.final_qty != null && Number(c.final_qty) !== Number(c.proposed_qty);
    const bl = balesOf(c) ? `<span class="po-sub">${n0(balesOf(c))} ${V("kiện", "bales")}</span>` : "";
    const cls = [v > 0 ? "mg-order" : "", firm ? "mg-firm" : "", bad ? "po-bad" : ""].filter(Boolean).join(" ");
    if (firm && editable) return `<td class="${cls}"><input class="po-in" type="number" min="0" ${mu ? `step="${mu}"` : ""} value="${v}" data-line="${esc(c.id)}" aria-label="PO ${esc(l.item?.item_code)}" title="${edited ? V(`Đã sửa · đề xuất ${n0(c.proposed_qty)}`, `Edited · proposed ${n0(c.proposed_qty)}`) : bad ? V("Chưa đúng MOQ / bội số", "Not a MOQ / multiple") : ""}">${edited ? `<span class="po-sub">${V("đề xuất", "prop.")} ${n0(c.proposed_qty)}</span>` : ""}${bl}</td>`;
    return `<td class="${cls}">${v ? n0(v) : ""}${bl}</td>`; }).join("");
  const prevCells = months.map((m) => { const c = cells[m.month]; if (!c || c.previous_qty == null) return `<td></td>`; const pv = Number(c.previous_qty) || 0, d = qtyOf(c) - pv; tp += pv;
    return `<td class="po-prev">${pv ? n0(pv) : "0"}${d ? `<span class="po-sub ${d > 0 ? "up" : "down"}">${d > 0 ? "+" : ""}${n0(d)}</span>` : ""}</td>`; }).join("");
  const r1 = `<tr class="mg-row mg-first mg-planned">${item}<td class="mg-label">${V("Số đặt", "Order qty")}</td>${qtyCells}<td class="mg-total">${tq ? n0(tq) : ""}</td></tr>`;
  const r2 = prev ? `<tr class="mg-row mg-prev"><td class="mg-label" title="${V("Số đã gửi NCC kỳ trước; dòng nhỏ = chênh lệch so với kỳ này", "Sent to the supplier last cycle; small line = change vs now")}">${V("Kỳ trước", "Last cycle")}</td>${prevCells}<td class="mg-total">${tp ? n0(tp) : ""}</td></tr>` : "";
  const det = open ? comps.map((k) => `<tr class="mg-row po-part-row"><td class="mg-item"><div class="mg-itembox"><small class="po-part-code">↳ ${esc(k.itemCode)}</small></div></td><td class="mg-label">${nDec(k.qtyPer, 4)} / ${V("bộ", "set")}</td>${months.map((m) => { const c = cells[m.month], q = c ? compQty(c, k.qtyPer) : 0; return `<td>${q ? nDec(q, 2) : ""}</td>`; }).join("")}<td class="mg-total"></td></tr>`).join("") : "";
  return r1 + r2 + det;
}
function poGroupRow(label, sub, span) { return `<tr class="demand-group-row"><td colspan="${span}"><span class="mg-stick"><strong>${label}</strong><small>${sub}</small></span></td></tr>`; }
function poBody(list, months, editable, span, keyOf = (x) => grpOf(x.l)) {
  const g = new Map();
  for (const x of list) { const k = keyOf(x); if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  return [...g.keys()].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true })).map((k) => { const rs = g.get(k), firm = rs.reduce((a, x) => a + Object.values(x.cells).filter((c) => c.zone === "firm").reduce((b, c) => b + qtyOf(c), 0), 0);
    return poGroupRow(esc(k), `${rs.length} ${V("mã", "items")}${firm ? ` · PO ${V("kỳ này", "this cycle")} ${n0(firm)}` : ""}`, span) + rs.map((x) => poRow(x, months, editable, span)).join(""); }).join("");
}
function poHead(months, showDue) {
  return `<thead><tr><th>${V("Mã hàng", "Item")}</th><th>${V("Mục", "Row")}</th>${months.map((m) => `<th class="${m.zone === "firm" ? "po-firm-h" : ""}">${m.zone === "firm" ? "PO " : ""}${mHd(m.month)}${showDue && m.orderByDate ? `<small>${V("hạn", "due")} ${dm(m.orderByDate)}</small>` : ""}</th>`).join("")}<th>${V("Tổng", "Total")}</th></tr></thead>`;
}
function poToolbar(title, picks, actions) {
  return `<div class="mg-toolbar"><h3 class="mg-title">${title}</h3>
    <label class="demand-search"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="poQ" value="${esc(S.poQ || "")}" placeholder="${V("Tìm mã, tên, NCC…", "Item, name, supplier…")}" title="${V("Tìm theo mã hàng, tên hàng hoặc mã NCC", "Search by item code, item name or supplier code")}"></label>
    <select id="poBy" aria-label="${V("Xem theo", "View by")}"><option value="sup"${S.poBy !== "group" ? " selected" : ""}>${V("Theo NCC", "By supplier")}</option><option value="group"${S.poBy === "group" ? " selected" : ""}>${V("Theo nhóm hàng", "By item group")}</option></select>
    ${picks}
    <label class="mrp-check"><input type="checkbox" id="poPrev"${S.poPrev !== false ? " checked" : ""}>${V("Hiện kỳ trước", "Show last cycle")}</label>
    <span class="mg-info" tabindex="0" title="${V("Ô xanh = số cần đặt. Viền cam = PO kỳ này (cam kết), các tháng sau là forecast. Ô sửa được khi kế hoạch còn nháp.", "Blue = quantity to order. Amber outline = PO this cycle (firm); later months are forecast. Editable while the plan is a draft.")}">ⓘ</span>
    <span class="mg-gap"></span>${actions}</div>`;
}
function grpSelect(groups, cur, id, allLabel) {
  return `<select id="${id}" aria-label="${V("Nhóm hàng", "Item group")}">${allLabel ? `<option value="">${allLabel}</option>` : ""}${groups.map(([g, n]) => `<option value="${esc(g)}"${g === cur ? " selected" : ""}>${esc(g)} · ${n}</option>`).join("")}</select>`;
}
/* "By item group": every supplier's plan lines of one group, grouped by supplier */
function groupLines(P) {
  const out = [];
  for (const p of P.plans) for (const x of planItems(p).list) out.push({ ...x, p });
  return out;
}
function vPlanGroup() {
  const P = D(), all = groupLines(P);
  const cnt = new Map(); for (const x of all) cnt.set(grpOf(x.l), (cnt.get(grpOf(x.l)) || 0) + 1);
  const groups = [...cnt.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  if (!S.poGroup || !cnt.has(S.poGroup)) S.poGroup = groups[0]?.[0] || "";
  const inGrp = all.filter((x) => grpOf(x.l) === S.poGroup), list = inGrp.filter(poHit);
  const ms = new Map(); for (const x of inGrp) for (const m of planMonths(x.p)) if (!ms.has(m.month)) ms.set(m.month, { month: m.month });
  const months = [...ms.values()].sort((a, b) => a.month.localeCompare(b.month)), span = months.length + 3;
  const firm = inGrp.reduce((a, x) => a + Object.values(x.cells).filter((c) => c.zone === "firm").reduce((b, c) => b + qtyOf(c), 0), 0);
  const sups = new Set(inGrp.map((x) => x.p.supplier_id));
  const g = new Map(); for (const x of list) { const k = x.p.supplier?.supplier_name || "?"; if (!g.has(k)) g.set(k, []); g.get(k).push(x); }
  const body = [...g.keys()].sort().map((k) => { const rs = g.get(k), p0 = rs[0].p, sd = deadline(p0), f0 = firmOf(p0);
    return poGroupRow(esc(k), `${rs.length} ${V("mã", "items")} · LT ${days(esc(p0.supplier?.lead_time_days))}${f0 ? ` · PO ${mlab(f0.month)}, ${V("hạn", "due")} ${dmy(f0.orderByDate)}` : ""} · ${esc(sd.txt)}`, span) + rs.map((x) => poRow(x, months, x.p.status === "draft" && can.edit() && S.checked, span)).join(""); }).join("");
  return `<section class="demand-table-card mrp-card mrp-grid-card po-card">
    ${poToolbar(`${esc(S.poGroup || "—")} · ${V(`${n0(inGrp.length)} mã · ${sups.size} NCC · PO kỳ này ${n0(firm)}`, `${n0(inGrp.length)} items · ${sups.size} suppliers · PO ${n0(firm)}`)}`,
      grpSelect(groups, S.poGroup, "poGrp"),
      `<button class="secondary" id="xlGrp"${S.checked && inGrp.length ? "" : " disabled"}>${ic("down")}${V("Xuất Excel nhóm", "Export group")}</button>`)}
    <div class="demand-table-scroll po-grid"><table class="mrp-grid-table">${poHead(months, false)}<tbody>
    ${list.length ? body : `<tr><td colspan="${span}" class="mz-empty">${V("Không có mã nào khớp.", "Nothing matches.")}</td></tr>`}
    </tbody></table></div>
    <p class="note po-note">${V("Mỗi NCC một khối; viền cam là PO kỳ này của NCC đó (lead time khác nhau nên tháng PO khác nhau).", "One block per supplier; the amber outline is that supplier's PO this cycle (lead times differ, so PO months differ).")}</p></section>`;
}
async function exportGroupXlsx() {
  const X = await loadXlsx(), P = D(), list = groupLines(P).filter((x) => grpOf(x.l) === S.poGroup);
  const ms = [...new Set(list.flatMap((x) => planMonths(x.p).map((m) => m.month)))].sort();
  const aoa = [["Item group", S.poGroup], ["Note", "Each supplier has its own firm PO month (column 'PO month'); quantities in later months are forecast. Cells of the PO month are marked with *"], [], ["Supplier", "PO month", "Order by", "Item", "Description", "Supplier item code", "MOQ", ...ms]];
  for (const x of list.sort((a, b) => String(a.p.supplier?.supplier_name).localeCompare(String(b.p.supplier?.supplier_name)))) { const f = firmOf(x.p);
    aoa.push([x.p.supplier?.supplier_name || "", f ? f.month : "-", f ? f.orderByDate : "-", x.l.item?.item_code || "", x.l.item?.item_name || x.l.description || "", x.l.supplier_item_code || "", Number(x.l.moq_qty) || 0, ...ms.map((m) => { const c = x.cells[m]; if (!c) return ""; return c.zone === "firm" ? { t: "n", v: qtyOf(c), z: '#,##0" *"' } : qtyOf(c); })]); } /* U183: PO cells stay numeric; the star is a number format */
  const wb = X.utils.book_new(), ws = X.utils.aoa_to_sheet(aoa); ws["!cols"] = [{ wch: 26 }, { wch: 10 }, { wch: 11 }, { wch: 30 }, { wch: 34 }, { wch: 16 }, { wch: 8 }, ...ms.map(() => ({ wch: 12 }))];
  X.utils.book_append_sheet(wb, ws, "Group plan"); X.writeFile(wb, `PO-nhom-${String(S.poGroup).replace(/[\\/:*?"<>|\s]+/g, "_")}.xlsx`); /* U182: keep Vietnamese letters */
}
function vPlan() {
  if (S.poBy === "group" && D().installed && D().plans.length) return vPlanGroup();
  const P = D(), fresh = freshStrip();
  if (!P.installed) return hero("KẾ HOẠCH ĐẶT HÀNG NCC", "Chưa có kế hoạch đặt hàng", "Cần cài phần cơ sở dữ liệu hoạch định cung ứng trước.") + fresh + emptyInstall();
  if (!P.plans.length) return hero("KẾ HOẠCH ĐẶT HÀNG NCC", "Chưa có kế hoạch đặt hàng cho kỳ này", "Kế hoạch cho từng NCC được tạo tự động sau mỗi lần chạy MRP.") + fresh + emptyRun();
  const p = P.plans.find((x) => x.supplier_id === S.sup) || P.plans.find(planHasOrder) || P.plans[0]; S.sup = p.supplier_id;
  const f = firmOf(p), st = deadline(p), months = planMonths(p), tot = planTotals(p), ft = tot.find((t) => t.zone === "firm") || { qty: 0, val: 0, cbm: 0, cont: 0 };
  const editable = p.status === "draft" && can.edit() && S.checked; /* U171: no edits on the browser copy before it is checked */
  const { list: allItems, hidden } = planItems(p);
  const gc = new Map(); for (const x of allItems) gc.set(grpOf(x.l), (gc.get(grpOf(x.l)) || 0) + 1);
  const supGroups = [...gc.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  if (S.poSupGrp && !gc.has(S.poSupGrp)) S.poSupGrp = "";
  const itemList = (S.poSupGrp ? allItems.filter((x) => grpOf(x.l) === S.poSupGrp) : allItems).filter(poHit), span = months.length + 3;
  const opens = Array.isArray(p.open_purchases) ? p.open_purchases : [];
  const bt = (p.lines || []).some((l) => l.components) ? bundleTotals(p, months) : null, btMiss = bt ? Math.max(0, ...bt.map((t) => t.missing)) : 0;
  const how = `${V(`Một file gửi ${esc(p.supplier?.supplier_name)} gồm PO${f ? ` cho ${mlabL(f.month)}` : ""} và forecast ${Math.max(0, months.length - 1)} tháng tiếp theo.`, `One file for ${esc(p.supplier?.supplier_name)} with the PO${f ? ` for ${mlabL(f.month)}` : ""} and the forecast for the next ${Math.max(0, months.length - 1)} months.`)} ${editable ? V("Số trong cột PO sửa được khi kế hoạch còn ở trạng thái nháp.", "PO column quantities can be edited while the plan is a draft.") : p.status === "draft" ? V("Tài khoản này chỉ được xem.", "This account can only view.") : V("Kế hoạch đã chốt, chỉ xem.", "The plan is locked, view only.")}`;
  const totRow = (lab, vals, first) => `<tr class="mg-row po-tot${first ? " mg-first" : ""}">${first ? `<td rowspan="${4 + (bt ? 1 : 0)}" class="mg-item"><div class="mg-itembox"><strong>${S.poSupGrp ? V("Tổng cả NCC", "Whole supplier") : V("Tổng", "Totals")}</strong><small>${V("theo tháng", "per month")}</small></div></td>` : ""}<td class="mg-label">${lab}</td>${vals}<td class="mg-total"></td></tr>`;
  const tots = [[V("Số lượng", "Quantity"), (t) => n0(t.qty)], [V("Thể tích (m³)", "Volume (m³)"), (t) => (t.cbm ? t.cbm.toFixed(1) : "—")], ["Container", (t) => (t.cbm ? t.cont.toFixed(2) : "—")], [V("Giá trị", "Value"), (t) => (t.val ? usd(t.val) : "—")]]
    .map(([lab, fn], i) => totRow(lab, tot.map((t) => `<td class="${t.zone === "firm" ? "mg-firm" : ""}">${fn(t)}</td>`).join(""), i === 0)).join("")
    + (bt ? totRow(V("Kiện / cont 40HC", "Bales / 40HC"), bt.map((t) => `<td>${t.bales == null ? `<span class="po-sub down">${V(`thiếu ${t.missing} dòng`, `${t.missing} missing`)}</span>` : t.bales ? `${n0(t.bales)} / ${t.cont == null ? "?" : t.cont.toFixed(2)}` : "—"}${t.missing && t.bales != null ? `<span class="po-sub down">+${t.missing} ${V("thiếu", "missing")}</span>` : ""}</td>`).join(""), false) : "");
  const kpi = (lab, val, cls = "") => `<span class="pok${cls ? ` ${cls}` : ""}"><small>${lab}</small><b>${val}</b></span>`;
  return `<section class="demand-table-card mrp-card mrp-grid-card po-card">
    ${poToolbar(`${f ? `PO ${mlabL(f.month)} · ${n0(ft.qty)} ${V("sp", "units")}` : V("Kỳ này không có PO", "No PO this cycle")}`,
      `<span class="po-supsel">${supSelect(P, p.supplier_id)}</span>${grpSelect(supGroups, S.poSupGrp, "poSupGrp", V("Tất cả nhóm", "All groups"))}`,
      `<span class="pill ${st.cls}">${ic(st.ico)}${st.txt}</span><span class="pill gray">${stLabel(p.status)}</span><button class="secondary" id="xl"${S.checked ? "" : ` disabled title="${V("Đang kiểm tra dữ liệu mới nhất…", "Checking for the latest data…")}"`}>${ic("down")}Excel</button>${can.approve() && p.status === "draft" && S.checked ? `<button class="secondary" id="lock">${ic("lock")}${V("Chốt", "Lock")}</button>` : ""}${can.approve() && p.status === "locked" ? `<button class="secondary" id="unlock">${V("Mở lại", "Reopen")}</button><button class="primary" id="sent">${ic("send")}${V("Đánh dấu đã gửi", "Mark as sent")}</button>` : ""}`)}
    <div class="po-kpis-line" title="${esc(how)}">${kpi(V("Hạn đặt PO", "Order by"), f ? dmy(f.orderByDate) : "—", st.k === "over" ? "bad" : st.k === "soon" ? "warn" : "")}${kpi(V("Hàng về", "Arrives"), f ? dmy(f.arrivalDate) : "—")}${kpi("Lead time", days(esc(p.supplier?.lead_time_days)))}${kpi(V("Giá trị PO", "PO value"), ft.val ? usd(ft.val) : V("chưa có giá", "no price"))}${kpi(V("Thể tích PO", "PO volume"), ft.cbm ? `${ft.cbm.toFixed(1)} m³ · ${ft.cont.toFixed(2)} cont` : "—")}${kpi(V("Mã cần đặt", "Items"), n0(allItems.length))}${kpi(esc(p.doc_no || ""), `${V("lần", "rev.")} ${esc(p.revision)}`)}
      ${S.poSupGrp || (S.poQ || "").trim() ? `<span class="po-filter-note">${V(`Đang lọc “${esc(S.poSupGrp || S.poQ.trim())}”: tổng, chỉ số và Excel vẫn là cả NCC.`, `Filtered to “${esc(S.poSupGrp || S.poQ.trim())}”: totals, figures and Excel cover the whole supplier.`)}</span>` : hidden ? `<span class="po-hidden">${V(`Ẩn ${n0(hidden)} mã không có kế hoạch`, `${n0(hidden)} items with nothing planned hidden`)}</span>` : ""}</div>
    <div class="demand-table-scroll po-grid"><table class="mrp-grid-table">${poHead(months, true)}<tbody>
    ${itemList.length ? poBody(itemList, months, editable, span) : `<tr><td colspan="${span}" class="mz-empty">${S.poQ ? V("Không có mã nào khớp.", "Nothing matches.") : V("NCC này không có mã nào cần đặt trong kỳ kế hoạch.", "This supplier has nothing to order in the plan horizon.")}</td></tr>`}
    ${tots}
    </tbody></table></div>
    <p class="note po-note">${V("File Excel lấy đúng số đang hiển thị (gồm số đã sửa nếu có), gồm bảng PO + forecast và danh sách PO đang về để NCC xác nhận ETA.", "The Excel file uses the quantities shown (including your edits): PO + forecast table and open POs for the supplier to confirm ETA.")}${btMiss ? ` <b class="po-filter-note">${V(`Có tháng còn ${btMiss} dòng chưa có số bộ/kiện, chưa tính vào container.`, `Up to ${btMiss} lines a month have no sets per bale.`)}</b>` : ""}</p></section>
  ${(() => { const pt = partTotals(allItems, months); return pt.length ? `<section class="panel"><div class="panel-head"><div><h2>${V("Tổng linh kiện theo tháng", "Parts total per month")}</h2><p>${V(`${pt.length} linh kiện · cộng mọi bộ rồi làm tròn lên một lần`, `${pt.length} parts · all sets added, then rounded up once`)}</p></div></div><div class="table-wrap" style="max-height:420px"><table><thead><tr><th>${V("Linh kiện", "Part")}</th>${months.map((m) => `<th class="num">${m.zone === "firm" ? "PO " : ""}${mlab(m.month)}</th>`).join("")}</tr></thead><tbody>${pt.map((r) => `<tr><td>${esc(r.code)}</td>${months.map((m) => `<td class="num${m.zone === "firm" ? " c-firm" : ""}">${r.q[m.month] ? n0(r.q[m.month]) : ""}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>` : ""; })()}
  <section class="panel"><div class="panel-head"><div><h2>PO đang về cần NCC xác nhận ETA</h2><p>${opens.length} dòng</p></div></div>${opens.length ? `<div class="table-wrap" style="max-height:300px"><table><thead><tr><th>Số PO</th><th>Mã hàng</th><th class="num">SL còn về</th><th>ETA kho</th></tr></thead><tbody>${opens.map((o) => `<tr><td>${esc(o.poNumber || o.po_number)}</td><td>${esc(o.itemCode || o.item_code)}</td><td class="num">${n0(o.openQty ?? o.open_qty)}</td><td>${dmy(o.etaDate || o.eta_date)}</td></tr>`).join("")}</tbody></table></div>` : `<p class="note">Không có PO đang về.</p>`}</section>`;
}

/* Louis 2026-12-27: bundle suppliers (Havas) — MOQ (pcs) and sets per bale per mattress SKU; import + edit grid */
function bundlePanel() {
  const P = D(), bs = P.suppliers.filter((x) => x.order_mode === "bundle");
  if (!bs.length || P.bundlePol == null) return "";
  const sup = bs.find((x) => x.id === S.bsup) || bs[0]; S.bsup = sup.id;
  const rows = new Map();
  for (const r of P.bundlePol.filter((r) => r.supplier_id === sup.id)) rows.set(r.item_id, { itemId: r.item_id, code: r.item?.item_code || "?", name: r.item?.item_name || "", moq: r.moq_qty, pcs: r.pcs_per_bale });
  /* U105: the list = current bundle mattresses of this supplier (v_mrp_bundle_components) + policy rows; policy rows no longer current go last, marked */
  const roots = P.bundleRoots ? [...new Map(P.bundleRoots.filter((r) => r.supplier_code === sup.supplier_code).map((r) => [String(r.root_item_code).trim().toUpperCase(), r])).values()] : null;
  if (roots) { const cur = new Set(); for (const r of roots) { const id = P.itemIds?.get(String(r.root_item_code).trim().toUpperCase()); if (!id) continue; cur.add(id); if (!rows.has(id)) rows.set(id, { itemId: id, code: r.root_item_code, name: r.root_description || "", moq: null, pcs: null }); else if (!rows.get(id).name) rows.get(id).name = r.root_description || ""; } for (const r of rows.values()) r.old = !cur.has(r.itemId); }
  else { const plan = P.plans.find((x) => x.supplier_id === sup.id); for (const l of plan?.lines || []) if (l.components && !rows.has(l.item_id)) rows.set(l.item_id, { itemId: l.item_id, code: l.item?.item_code || "?", name: l.item?.item_name || "", moq: null, pcs: null }); }
  const list = [...rows.values()].sort((a, b) => (!!a.old - !!b.old) || (a.pcs > 0) - (b.pcs > 0) || cmpBySize(a, b));
  S.bList = list;
  const miss = list.filter((r) => !r.old && !(Number(r.pcs) > 0)).length, olds = list.filter((r) => r.old).length, ed = can.edit();
  const rep = S.bimp;
  return `<section class="panel" id="bundlePol"><div class="panel-head"><div><h2>${V("Đặt theo bộ: MOQ & số bộ/kiện", "Order by set: MOQ & sets per bale")}</h2><p>${V(`${list.length - olds} SKU nệm đang đặt theo bộ · ${miss} chưa có số bộ/kiện · MOQ trống = tạm 50${olds ? ` · ${olds} dòng cũ không còn trong BOM` : ""}`, `${list.length - olds} current mattress SKUs · ${miss} without sets per bale · empty MOQ = 50 for now${olds ? ` · ${olds} old rows no longer in the BOM` : ""}`)}</p></div>
    <div class="dl-act">${bs.length > 1 ? `<select id="bsup">${bs.map((x) => `<option value="${esc(x.id)}" ${x.id === sup.id ? "selected" : ""}>${esc(x.supplier_name)}</option>`).join("")}</select>` : `<span class="pill gray">${esc(sup.supplier_name)}</span>`}
    <button type="button" class="secondary" id="bpolExport">${ic("down")}${V("Xuất danh sách", "Export list")}</button>
    ${ed ? `<label class="secondary file-btn">${ic("box")}${V("Nhập file MOQ", "Import MOQ file")}<input type="file" id="bpolFile" accept=".xlsx,.xls,.csv" hidden></label>` : ""}</div></div>
    <p class="note">${V("File cần 3 cột: SKU nệm, MOQ (pcs), Số bộ/kiện. SKU so khớp với mã hàng không phân biệt hoa thường. Chạy lại MRP sau khi nhập.", "The file needs 3 columns: SKU nệm, MOQ (pcs), Số bộ/kiện. SKUs match item codes case-insensitively. Run MRP again after importing.")}</p>
    ${rep ? `<div class="note ${rep.bad.length ? "warn" : ""}">${V(`Đã lưu ${rep.ok} dòng.`, `Saved ${rep.ok} rows.`)}${rep.bad.length ? ` ${V(`${rep.bad.length} dòng không nhập được (SKU không khớp mã hàng hoặc số không hợp lệ):`, `${rep.bad.length} rows not imported (SKU matches no item, or invalid number):`)} <b>${rep.bad.slice(0, 40).map(esc).join(", ")}${rep.bad.length > 40 ? " …" : ""}</b>` : ""}</div>` : ""}
    ${list.length ? `<div class="table-wrap" style="max-height:420px"><table><thead><tr><th>${V("SKU nệm", "Mattress SKU")}</th><th>${V("Mô tả", "Description")}</th><th class="num">MOQ (pcs)</th><th class="num">${V("Số bộ/kiện", "Sets per bale")}</th></tr></thead><tbody>${list.map((r) => `<tr${r.old ? ' class="muted-row"' : ""}><td>${esc(r.code)}${r.old ? ` <span class="pill gray" title="${V("Không còn là nệm đặt theo bộ của NCC này", "No longer a set-ordered mattress of this supplier")}">${V("cũ", "old")}</span>` : ""}</td><td class="muted">${esc(r.name)}</td><td class="num">${ed ? `<input class="lt-in" type="number" min="0" data-bpol="${esc(r.itemId)}" data-f="moq_qty" value="${r.moq ?? ""}" placeholder="50" aria-label="MOQ ${esc(r.code)}">` : n0(r.moq ?? 50)}</td><td class="num">${ed ? `<input class="lt-in${Number(r.pcs) > 0 ? "" : " warn"}" type="number" min="0" data-bpol="${esc(r.itemId)}" data-f="pcs_per_bale" value="${r.pcs ?? ""}" aria-label="${V("Số bộ/kiện", "Sets per bale")} ${esc(r.code)}">` : r.pcs ?? "—"}</td></tr>`).join("")}</tbody></table></div>` : `<p class="note">${V("Chưa có SKU nệm nào. Nhập file hoặc chạy MRP để có danh sách.", "No mattress SKUs yet. Import a file or run MRP.")}</p>`}</section>`;
}
async function saveBundlePol(supplierId, rows) {
  await rest("bundle_item_policy?on_conflict=supplier_id,item_id", { method: "POST", body: rows.map((r) => ({ supplier_id: supplierId, ...r })), headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
}
async function importBundlePol(file) {
  const X = await loadXlsx(), wb = X.read(await file.arrayBuffer(), { type: "array" });
  const aoa = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
  const fold = (x) => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
  const hi = aoa.findIndex((r) => r.some((c) => fold(c).startsWith("sku")));
  if (hi < 0) throw new Error(V("Không thấy cột SKU nệm trong file.", "No SKU column found in the file."));
  const h = aoa[hi].map(fold), cS = h.findIndex((x) => x.startsWith("sku")), cM = h.findIndex((x) => x.startsWith("moq")), cP = h.findIndex((x) => x.includes("kien") || x.includes("bale"));
  const items = await restAll("item_master?select=id,item_code&order=id.asc"), byCode = new Map(items.map((i) => [String(i.item_code).trim().toUpperCase(), i.id]));
  /* U101: only the columns the file has; a blank cell keeps the current value. U102: 0 / text rejected and listed */
  const cur = new Map((D().bundlePol || []).filter((r) => r.supplier_id === S.bsup).map((r) => [r.item_id, r]));
  const parse = (v) => { const t = String(v ?? "").trim().replace(/,/g, ""); if (!t) return { blank: true }; const n = Number(t); return Number.isFinite(n) && n > 0 ? { n: Math.round(n) } : { bad: true }; };
  const out = new Map(), bad = [];
  for (const r of aoa.slice(hi + 1)) {
    const sku = String(r[cS] ?? "").trim(); if (!sku) continue;
    const id = byCode.get(sku.toUpperCase()); if (!id) { bad.push(sku); continue; }
    const m = cM >= 0 ? parse(r[cM]) : { blank: true }, k = cP >= 0 ? parse(r[cP]) : { blank: true };
    if (m.bad || k.bad) { bad.push(`${sku} (${V("số không hợp lệ", "invalid number")})`); continue; }
    const c = cur.get(id) || {};
    out.set(id, { item_id: id, moq_qty: m.blank ? c.moq_qty ?? null : m.n, pcs_per_bale: k.blank ? c.pcs_per_bale ?? null : k.n });
  }
  if (out.size) await saveBundlePol(S.bsup, [...out.values()]);
  return { ok: out.size, bad: [...new Set(bad)] };
}
function vLt() {
  const P = D(), fresh = freshStrip();
  if (!P.installed) return hero("LEAD TIME & CHÍNH SÁCH NCC", "Chưa khai báo được lead time", "Cần cài phần cơ sở dữ liệu hoạch định cung ứng trước.") + fresh + emptyInstall();
  const runDate = P.run?.run_date || todayLocal(), needDay = P.settings?.need_day || 7;
  const poFor = (lt) => { let [y, m] = runDate.split("-").map(Number); for (let k = 0; k < 36; k++) { const mm = ((m - 1 + k) % 12) + 1, yy = y + Math.floor((m - 1 + k) / 12); const need = `${yy}-${String(mm).padStart(2, "0")}-${String(needDay).padStart(2, "0")}`; const ob = addDays(need, -lt); if (ob >= runDate) return { month: need.slice(0, 7), ob }; } return null; };
  const supName = Object.fromEntries(P.suppliers.map((s) => [s.id, s.supplier_name]));
  const sups = [...P.suppliers].filter((s) => !S.ltOnlyMissing || !(Number(s.lead_time_days) > 0)).sort((a, b) => (Number(a.lead_time_days) > 0) - (Number(b.lead_time_days) > 0) || String(a.supplier_name).localeCompare(String(b.supplier_name)));
  return `<section class="hero"><div><span>LEAD TIME &amp; CHÍNH SÁCH NCC</span><h2>Mỗi nhà cung cấp một lead time được khai báo</h2><p title="Lead time tính từ ngày đặt PO đến ngày hàng về kho (sản xuất + vận chuyển). Mã nào khác thì ghi đè ở bảng dưới. Cột &quot;PO cho tháng&quot; tính theo ngày chạy ${dmy(runDate)}.">Lead time tính từ ngày đặt PO đến ngày hàng về kho (sản xuất + vận chuyển). Mã nào khác thì ghi đè ở bảng dưới. Cột "PO cho tháng" tính theo ngày chạy ${dmy(runDate)}.</p></div></section>
  ${fresh}${missingPanel()}${bundlePanel()}
  <section class="panel"><div class="panel-head"><div><h2>Nhà cung cấp</h2><p>${P.suppliers.length} NCC đang hoạt động${can.edit() ? " · sửa lead time rồi bấm ra ngoài để lưu" : ""}</p></div></div>
  ${P.suppliers.length ? `<div class="table-wrap" style="max-height:560px"><table><thead><tr><th>Nhà cung cấp</th><th>Mã</th><th class="num">Lead time (ngày)</th><th>PO cho tháng</th><th>Hạn đặt PO</th><th class="num">Số mã</th><th title="${V("Đặt theo bộ: kế hoạch gửi NCC tính theo nệm (bộ), linh kiện xem ở dòng con", "Order by set: the plan sent to this supplier counts mattresses (sets); parts show as sub-rows")}">${V("Đặt theo bộ", "Order by set")}</th></tr></thead><tbody>${sups.map((s) => { const lt = Number(s.lead_time_days) || 0, r = lt ? poFor(lt) : null; return `<tr><td><b>${esc(s.supplier_name)}</b>${s.source_vendor_name && s.source_vendor_name !== s.supplier_name ? `<br><span class="muted">${esc(s.source_vendor_name)}</span>` : ""}</td><td class="muted">${esc(s.supplier_code)}</td><td class="num">${can.edit() ? `<input class="lt-in" type="number" min="0" max="730" data-lt="${esc(s.id)}" value="${lt}" aria-label="Lead time ${esc(s.supplier_name)}">` : lt}</td><td>${r ? mlabL(r.month) : '<span class="pill red">Chưa có lead time</span>'}</td><td>${r ? dmy(r.ob) : "—"}</td><td class="num">${P.policies.filter((x) => x.supplier_id === s.id).length}</td><td><label class="check-row"><input type="checkbox" data-omode="${esc(s.id)}" ${s.order_mode === "bundle" ? "checked" : ""} ${can.edit() ? "" : "disabled"} aria-label="${V("Đặt theo bộ", "Order by set")} ${esc(s.supplier_name)}">${s.order_mode === "bundle" ? V("Theo bộ", "By set") : V("Theo linh kiện", "By part")}</label></td></tr>`; }).join("")}</tbody></table></div>`
    : `<div class="empty-state"><h3>Chưa có nhà cung cấp</h3><p>Danh sách NCC được tạo từ file PO (tên vendor trong Fishbowl) hoặc file mẫu nạp dữ liệu MRP. Sau khi có NCC, khai báo lead time ở đây.</p></div>`}</section>
  <section class="panel"><div class="panel-head"><div><h2>Chính sách theo mã hàng</h2><p>${P.policies.length} dòng · trống = dùng lead time của NCC</p></div></div>
  ${P.policies.length ? `<div class="table-wrap" style="max-height:460px"><table class="pol-table"><thead><tr><th>Mã hàng</th><th>NCC</th><th>Mã NCC</th><th class="num">LT riêng</th><th class="num">MOQ</th><th class="num">Bội số</th><th class="num">Tồn an toàn</th><th class="num">m³/sp</th><th class="num">Giá mua</th></tr></thead><tbody>${P.policies.map((x) => `<tr><td>${esc(x.item?.item_code)}</td><td>${esc(supName[x.supplier_id] || "")}</td><td class="muted">${esc(x.supplier_item_code || "")}</td><td class="num">${x.lead_time_days_override ?? '<span class="muted">—</span>'}</td><td class="num">${n0(x.moq_qty)}</td><td class="num">${n0(x.order_multiple)}</td><td class="num">${n0(x.safety_stock_qty)}</td><td class="num">${x.unit_cbm ?? "—"}</td><td class="num">${x.unit_cost != null ? usd(x.unit_cost) : "—"}</td></tr>`).join("")}</tbody></table></div>`
    : `<p class="note">Chưa có chính sách theo mã hàng.</p>`}</section>`;
}


/* ------------------------------------------------------------------ Edge Functions */
async function invokeFn(name, body) {
  const s = await validSession();
  if (!s) throw new ApiError("Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.", 401);
  const r = await fetch(`${CFG.url}/functions/v1/${name}`, { method: "POST", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Lỗi ${r.status} khi gọi ${name}`);
  return j;
}

/** Used by the React Forecast screen (web/src/screens/supply/Forecasting.tsx): save the rule forecast as a version and approve it for MRP. */
export async function publishForecast() {
  // forecast-run v11 (Agent 3): {approve:true} saves and approves in one call
  const r = await invokeFn("forecast-run", { approve: true });
  if (!r.forecastVersionId) throw new Error("forecast-run không trả về phiên bản.");
  if (r.status !== "approved") await rpc("approve_forecast_version", { p_version_id: r.forecastVersionId });
  S.data = null; S.loadedAt = 0;
  return r;
}
export async function approvedForecast() {
  const x = await rest("forecast_version?select=id,version_name,status,start_month,end_month,approved_at,created_at&status=eq.approved&order=approved_at.desc&limit=1");
  return x[0] || null;
}
/* ------------------------------------------------------------------ Forecast */
const FC_STATUS = { draft: ["amber", "Bản nháp"], submitted: ["amber", "Chờ duyệt"], approved: ["green", "Đã duyệt · MRP dùng bản này"], locked: ["green", "Đã khoá"], archived: ["", "Lưu trữ"] };
async function loadFcLines(id) {
  S.fcLines = { id, rows: null };
  route();
  const rows = await restAll(`forecast_line?select=demand_month,final_qty,item:item_master(item_code,item_name)&version_id=eq.${encodeURIComponent(id)}&order=demand_month.asc,id.asc`);
  if (S.fcLines?.id === id) { S.fcLines.rows = rows; route(); }
}
function fcPivot(lines, codeOf, monthOf, qtyOf) {
  const months = [...new Set(lines.map(monthOf))].sort();
  const by = new Map();
  for (const l of lines) { const k = codeOf(l); if (!by.has(k)) by.set(k, { code: k, total: 0, m: {} }); const g = by.get(k); const q = Number(qtyOf(l)) || 0; g.m[monthOf(l)] = (g.m[monthOf(l)] || 0) + q; g.total += q; }
  return { months, items: [...by.values()].sort((a, b) => b.total - a.total) };
}
function fcTable(pv, limit = 150) {
  const q = (S.fcSearch || "").trim().toLowerCase();
  const items = pv.items.filter((i) => !q || i.code.toLowerCase().includes(q));
  return `<div class="form-grid" style="margin-bottom:10px"><label>Tìm mã hàng<input id="fcSearch" value="${esc(S.fcSearch || "")}" placeholder="Gõ mã hàng rồi Enter"></label></div>
  <div class="table-wrap" style="max-height:520px"><table><thead><tr><th>Mã hàng</th><th class="num">Tổng</th>${pv.months.map((m) => `<th class="num">${mlab(m)}</th>`).join("")}</tr></thead><tbody>
  ${items.slice(0, limit).map((i) => `<tr><td>${esc(i.code)}</td><td class="num"><b>${n0(i.total)}</b></td>${pv.months.map((m) => `<td class="num">${i.m[m] ? n0(i.m[m]) : '<span class="muted">·</span>'}</td>`).join("")}</tr>`).join("")}
  </tbody></table></div><p class="note">${items.length > limit ? `Hiện ${limit}/${n0(items.length)} mã lớn nhất. Tìm theo mã để xem mã khác.` : `${n0(items.length)} mã.`}</p>`;
}
function vForecast() {
  const P = D(), fresh = freshStrip();
  if (!P.installed) return hero("FORECAST", "Chưa thể tạo forecast", "Cần cài phần cơ sở dữ liệu hoạch định cung ứng trước.") + fresh + emptyInstall();
  const V = P.versions || [], approved = V.find((v) => v.status === "approved");
  const pre = S.fcPreview;
  const tools = can.edit() ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="secondary" id="fcPreview">${ic("trend")}Xem trước forecast</button><button class="primary" id="fcSave">${ic("check")}Tạo forecast (bản nháp)</button></div>` : "";
  const warn = (w) => (w && w.length ? `<div class="note"><b>Lưu ý:</b><ul>${w.map((x) => `<li>${esc(typeof x === "string" ? x : x.message || JSON.stringify(x))}</li>`).join("")}</ul></div>` : "");
  return `<section class="hero"><div><span>FORECAST · TỰ TÍNH TỪ LỊCH SỬ BÁN</span><h2>${approved ? `Đang dùng: ${esc(approved.version_name)}` : "Chưa có forecast được duyệt"}</h2><p>App tự tính forecast từ file bán hàng mới nhất và Part Master theo công thức (doanh số tháng đủ gần nhất ÷ hệ số mùa vụ của tháng đó × tỷ trọng mã × hệ số mùa vụ tháng dự báo). Tạo bản nháp, kiểm tra, rồi bấm Duyệt. MRP chỉ dùng bản đã duyệt.</p></div>
    <div class="meta"><div><small>Bản đã duyệt</small><b>${approved ? dmy(approved.approved_at || approved.created_at) : "—"}</b></div><div><small>Số phiên bản</small><b>${V.length}</b></div></div></section>
  ${fresh}
  <section class="panel"><div class="panel-head"><div><h2>Tạo forecast mới</h2><p>Xem trước không lưu gì. Tạo forecast sẽ lưu thành bản nháp, chưa ảnh hưởng MRP cho tới khi được duyệt.</p></div>${tools}</div>
  ${S.fcBusy ? `<div class="loading"><div class="spin"></div>${esc(S.fcBusy)}</div>` : ""}
  ${pre ? `<div class="kpi-grid"><div class="kpi blue"><span>Tháng chốt số liệu</span><strong>${esc(pre.cutoff_month ? mlabL(pre.cutoff_month) : "—")}</strong><small>${esc(pre.version_name || "")}</small></div><div class="kpi"><span>Mã có forecast</span><strong>${n0(pre.items)}</strong><small>${n0(pre.lines)} dòng · ${n0(pre.months)} tháng</small></div><div class="kpi"><span>Dòng bán đã đọc</span><strong>${n0(pre.sales_rows)}</strong><small>Từ lần nhập bán hàng mới nhất</small></div></div>${warn(pre.warnings)}
    ${pre.payload?.lines ? fcTable(fcPivot(pre.payload.lines.filter((l) => l.statistical_qty > 0), (l) => l.item_code, (l) => l.month, (l) => l.statistical_qty)) : ""}` : ""}
  </section>
  <section class="panel"><div class="panel-head"><div><h2>Các phiên bản forecast</h2><p>Chỉ một bản ở trạng thái Đã duyệt. Duyệt bản mới thì bản cũ tự chuyển sang Lưu trữ.</p></div></div>
  ${V.length ? `<div class="table-wrap"><table><thead><tr><th>Phiên bản</th><th>Trạng thái</th><th>Từ tháng</th><th>Đến tháng</th><th>Tạo lúc</th><th></th></tr></thead><tbody>${V.map((v) => { const st = FC_STATUS[v.status] || ["", v.status]; return `<tr${S.fcLines?.id === v.id ? ' class="sel"' : ""}><td><b>${esc(v.version_name)}</b><br><span class="muted">${esc(v.algorithm_key || "")}</span></td><td><span class="pill ${st[0]}">${esc(st[1])}</span></td><td>${mlabL(v.start_month)}</td><td>${mlabL(v.end_month)}</td><td>${dmy(v.created_at)}</td><td style="white-space:nowrap"><button class="secondary" data-fcview="${esc(v.id)}">Xem</button> ${can.edit() && ["draft", "submitted"].includes(v.status) ? `<button class="primary" data-fcapprove="${esc(v.id)}">${ic("check")}Duyệt</button>` : ""}</td></tr>`; }).join("")}</tbody></table></div>` : `<p class="note">Chưa có phiên bản nào. Bấm "Tạo forecast" ở trên.</p>`}</section>
  ${S.fcLines ? `<section class="panel"><div class="panel-head"><div><h2>Chi tiết: ${esc((V.find((v) => v.id === S.fcLines.id) || {}).version_name || "")}</h2><p>Số lượng forecast cuối cùng theo mã và tháng</p></div></div>${S.fcLines.rows ? (S.fcLines.rows.length ? fcTable(fcPivot(S.fcLines.rows, (l) => l.item?.item_code || "?", (l) => ym(l.demand_month), (l) => l.final_qty)) : `<p class="note">Phiên bản này chưa có dòng nào.</p>`) : `<div class="loading"><div class="spin"></div>Đang tải…</div>`}</section>` : ""}`;
}

/* ------------------------------------------------------------------ Excel template import */
const TPL = {
  "1_NCC": ["suppliers", ["supplier_code", "supplier_name", "lead_time_days", "buffer_days", "container_cbm", "source_vendor_name"]],
  "2_NCC_MaHang": ["policies", ["item_code", "supplier_code", "supplier_item_code", "moq_qty", "order_multiple", "safety_stock_method", "safety_stock_qty", "safety_stock_days", "lead_time_days_override", "unit_cbm", "unit_cost", "is_preferred"]],
  "4_BOM": ["bom", ["fg_code", "component_code", "qty_per", "uom", "scrap_pct"]],
  "5_TonKho": ["inventory", ["item_code", "warehouse", "on_hand_qty", "allocated_qty", "quality_hold_qty", "snapshot_date"]],
  "6_PO_DangVe": ["open_pos", ["po_number", "supplier_code", "item_code", "open_qty", "eta_date"]],
  "7_DonBan_DangMo": ["open_sales", ["item_code", "month", "qty", "so_number"]],
};
const SHEET_VI = { "1_NCC": "Nhà cung cấp", "2_NCC_MaHang": "Chính sách mã hàng", "3_Forecast": "Forecast", "4_BOM": "BOM", "5_TonKho": "Tồn kho", "6_PO_DangVe": "PO đang về", "7_DonBan_DangMo": "Đơn bán đang mở" };
// Example rows shipped in the template (row 5). Skipped so they never get imported by mistake.
const EXAMPLE_KEYS = new Set(["HAVAS|Havas|90", 'ECOFLEX 11" Mattress-QUEEN|HAVAS|HV-ECOFLEX11-QUEEN', "MATTRESS-QUEEN-A|FOAM-CFN30100W|12.5", 'ECOFLEX 11" Mattress-QUEEN|WC|90', 'PO-HV-2610|HAVAS|ECOFLEX 11" Mattress-QUEEN', 'ECOFLEX 11" Mattress-QUEEN|2027-01|12', 'ECOFLEX 11" Mattress-QUEEN||48']);
const cellStr = (v) => (v == null ? "" : v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}` : String(v).trim());
const monthHeader = (v) => { if (typeof v === "number" && v > 20000) { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toISOString().slice(0, 7); } const s = cellStr(v); const m = s.match(/^(\d{4})-(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, "0")}` : null; };
async function parseTemplate(file) {
  const X = await loadXlsx();
  const wb = X.read(await file.arrayBuffer(), { cellDates: false });
  const out = {}, counts = {}, skipped = [];
  for (const [sheet, [key, cols]] of Object.entries(TPL)) {
    const ws = wb.Sheets[sheet]; if (!ws) continue;
    const aoa = X.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
    const rows = [];
    for (let i = 4; i < aoa.length; i++) {
      const r = aoa[i] || []; if (!r.some((v) => v != null && String(v).trim() !== "")) continue;
      const vals = cols.map((_, k) => cellStr(r[k]));
      if (EXAMPLE_KEYS.has(vals.slice(0, 3).join("|"))) { skipped.push(`${SHEET_VI[sheet]} dòng ${i + 1}`); continue; }
      const o = { row: i + 1 }; cols.forEach((c, k) => { if (vals[k] !== "") o[c] = vals[k]; }); rows.push(o);
    }
    if (rows.length) { out[key] = rows; counts[sheet] = rows.length; }
  }
  const fs = wb.Sheets["3_Forecast"];
  if (fs) {
    const aoa = X.utils.sheet_to_json(fs, { header: 1, raw: true, defval: null });
    const head = (aoa[3] || []).map(monthHeader), rows = [];
    for (let i = 4; i < aoa.length; i++) {
      const r = aoa[i] || [], code = cellStr(r[0]); if (!code) continue;
      if (EXAMPLE_KEYS.has(`${code}||${cellStr(r[2])}`) && r.slice(2).every((v) => v == null || cellStr(v) === "48")) { skipped.push(`Forecast dòng ${i + 1}`); continue; }
      for (let k = 2; k < r.length; k++) if (head[k] && r[k] != null && cellStr(r[k]) !== "") rows.push({ row: i + 1, item_code: code, month: head[k], qty: cellStr(r[k]) });
    }
    if (rows.length) { out.forecast = rows; counts["3_Forecast"] = rows.length; }
  }
  return { payload: out, counts, skipped, fileName: file.name };
}
const COUNT_VI = { suppliers: "NCC", policies: "chính sách mã hàng", boms: "BOM", bom_lines: "dòng BOM", forecast_lines: "dòng forecast", inventory: "dòng tồn kho", open_pos: "dòng PO đang về", open_sales: "dòng đơn bán", items_created: "mã hàng mới" };
function vImport() {
  const P = D(), fresh = freshStrip(), I = S.imp;
  if (!P.installed) return hero("NẠP DỮ LIỆU MRP", "Chưa thể nạp dữ liệu", "Cần cài phần cơ sở dữ liệu hoạch định cung ứng trước.") + fresh + emptyInstall();
  const res = I?.result;
  return `<section class="hero"><div><span>NẠP DỮ LIỆU MRP TỪ FILE EXCEL</span><h2>Nạp tồn kho, lead time, chính sách NCC bằng file mẫu</h2><p title="Tải file mẫu, điền các sheet cần thiết (sheet nào không dùng thì để trống), rồi chọn file. App kiểm tra trước, báo lỗi theo từng dòng Excel; chỉ khi không còn lỗi mới cho ghi vào hệ thống. Dòng ví dụ (dòng 5) trong file mẫu được tự bỏ qua.">Tải file mẫu, điền các sheet cần thiết (sheet nào không dùng thì để trống), rồi chọn file. App kiểm tra trước, báo lỗi theo từng dòng Excel; chỉ khi không còn lỗi mới cho ghi vào hệ thống. Dòng ví dụ (dòng 5) trong file mẫu được tự bỏ qua.</p></div></section>
  ${fresh}
  <section class="panel"><div class="panel-head"><div><h2>Bước 1 · Tải file mẫu</h2><p>7 sheet: NCC + lead time, chính sách mã hàng, forecast, BOM, tồn kho, PO đang về, đơn bán đang mở.</p></div><a class="secondary btn-link" href="supply/Mau_nap_du_lieu_MRP.xlsx" download>${ic("down")}Tải file mẫu</a></div></section>
  <section class="panel"><div class="panel-head"><div><h2>Bước 2 · Chọn file đã điền và kiểm tra</h2><p>${can.edit() ? "Chỉ kiểm tra, chưa ghi gì." : "Tài khoản này chỉ được xem, không nạp dữ liệu được."}</p></div></div>
    ${can.edit() ? `<div class="form-grid"><label>File Excel<input type="file" id="impFile" accept=".xlsx,.xls"></label><label class="check-row"><input type="checkbox" id="impCreate"${I?.createMissing ? " checked" : ""}> Tự tạo mã hàng chưa có trong Master Data</label></div>` : ""}
    ${I?.busy ? `<div class="loading"><div class="spin"></div>${esc(I.busy)}</div>` : ""}
    ${I?.parsed ? `<p class="note">File <b>${esc(I.parsed.fileName)}</b>: ${Object.entries(I.parsed.counts).map(([s, n]) => `${SHEET_VI[s]} ${n0(n)} dòng`).join(" · ") || "không có dòng dữ liệu nào"}.${I.parsed.skipped.length ? ` Đã bỏ qua dòng ví dụ: ${esc(I.parsed.skipped.join(", "))}.` : ""}</p>` : ""}
    ${res ? `${res.errors?.length ? `<div class="alerts">${res.errors.slice(0, 200).map((e) => `<div class="alert high">${ic("alert")}<div><b>${esc(SHEET_VI[e.sheet] || e.sheet)} · dòng ${esc(e.row ?? "")}${e.field ? " · " + esc(e.field) : ""}</b>${esc(e.message)}</div></div>`).join("")}</div><p class="note">${n0(res.errors.length)} lỗi. Sửa trong file rồi chọn lại.</p>` : res.written ? `<div class="note ok"><b>Đã ghi vào hệ thống:</b> ${Object.entries(res.counts || {}).filter(([k]) => COUNT_VI[k]).map(([k, v]) => `${n0(v)} ${COUNT_VI[k]}`).join(" · ")}. Vào màn Chạy MRP để chạy lại.</div>` : `<div class="note ok"><b>Không có lỗi.</b> Bấm "Ghi vào hệ thống" để lưu.</div>`}
      ${res.warnings?.length ? `<div class="note"><b>Lưu ý:</b><ul>${res.warnings.slice(0, 50).map((w) => `<li>${esc(SHEET_VI[w.sheet] || w.sheet || "")}${w.row ? " dòng " + esc(w.row) : ""}: ${esc(w.message || JSON.stringify(w))}</li>`).join("")}</ul></div>` : ""}
      ${!res.written && !res.errors?.length && can.edit() ? `<button class="primary" id="impWrite">${ic("db")}Ghi vào hệ thống</button>` : ""}` : ""}
  </section>`;
}
async function importCheck() {
  const f = $("impFile")?.files?.[0]; if (!f) return;
  S.imp = { busy: "Đang đọc file…", createMissing: $("impCreate")?.checked }; route();
  try {
    S.imp.parsed = await parseTemplate(f);
    S.imp.busy = "Đang kiểm tra trên Supabase…"; route();
    S.imp.result = await rpc("import_planning_template", { p: S.imp.parsed.payload, p_dry_run: true, p_create_missing_items: !!S.imp.createMissing });
  } catch (e) { toast(friendly(e)); }
  S.imp.busy = null; route();
}
async function importWrite() {
  const I = S.imp; if (!I?.parsed) return;
  I.busy = "Đang ghi vào hệ thống…"; route();
  try {
    I.result = await rpc("import_planning_template", { p: I.parsed.payload, p_dry_run: false, p_create_missing_items: !!I.createMissing });
    if (I.result?.written) { toast("Đã nạp dữ liệu."); const keep = S.imp; await loadAll(); S.imp = keep; route(); return; }
  } catch (e) { toast(friendly(e)); }
  I.busy = null; route();
}

/* ------------------------------------------------------------------ data still missing (shown on Lead time) */
function missingPanel() {
  const P = D();
  const noLt = P.suppliers.filter((s) => !(Number(s.lead_time_days) > 0));
  const inv = S.data.fresh.inv;
  const ltAlerts = (P.alerts || []).filter((a) => a.type === "missing_lead_time").length;
  const approved = (P.versions || []).some((v) => v.status === "approved");
  const bPcs = (P.bundleIssues || []).filter((x) => x.issue_type === "bundle_without_pcs_per_bale"), bWid = (P.bundleIssues || []).filter((x) => x.issue_type === "bundle_without_bale_width");
  const items = [
    [noLt.length, `${n0(noLt.length)}/${n0(P.suppliers.length)} nhà cung cấp chưa có lead time`, "Điền ở bảng bên dưới (ô Lead time), hoặc nạp sheet 1_NCC trong file mẫu."],
    [!inv, "Chưa có tồn kho", 'Nạp sheet 5_TonKho ở màn <a href="#nap-du-lieu">Nạp dữ liệu MRP</a>.'],
    [!approved, "Chưa có forecast được duyệt", 'Tạo và duyệt ở màn <a href="#forecast">Forecast</a>.'],
    [ltAlerts, `${n0(ltAlerts)} cảnh báo "thiếu lead time" từ lần chạy MRP gần nhất`, "Sẽ hết sau khi điền lead time và chạy lại MRP."],
    [bPcs.length, V(`${n0(bPcs.length)} nệm đặt theo bộ chưa có số bộ/kiện`, `${n0(bPcs.length)} set-ordered mattresses have no sets per bale`), V('Chưa tính được kiện và container cho các nệm này. Điền ở bảng <a href="#bundlePol" data-jump="bundlePol">Đặt theo bộ: MOQ & số bộ/kiện</a> bên dưới, hoặc xuất danh sách ra Excel, điền rồi nhập lại.', 'Bales and containers cannot be counted for them. Fill them in the <a href="#bundlePol" data-jump="bundlePol">Order by set</a> table below, or export the list, fill it in Excel and import it back.')],
    [bWid.length, V(`${n0(bWid.length)} nệm chưa có khổ kiện (không tính được số kiện/container)`, `${n0(bWid.length)} mattresses have no bale width (bales per container unknown)`), `${bWid.slice(0, 20).map((x) => `<code>${esc(x.entity_code)}</code>`).join(", ")}${bWid.length > 20 ? " …" : ""}`],
  ].filter((x) => x[0]);
  if (!items.length) return `<div class="note ok"><b>Đủ dữ liệu để chạy MRP.</b></div>`;
  return `<section class="panel"><div class="panel-head"><div><h2>Dữ liệu cần bổ sung</h2><p>MRP chạy được nhưng kết quả sẽ thiếu cho tới khi bổ sung các mục này</p></div>${noLt.length ? `<label class="check-row"><input type="checkbox" id="ltOnlyMissing"${S.ltOnlyMissing ? " checked" : ""}> Chỉ hiện NCC chưa có lead time</label>` : ""}</div>
    <div class="alerts">${items.map((x) => `<div class="alert high">${ic("alert")}<div><b>${x[1]}</b>${x[2]}</div></div>`).join("")}</div></section>`;
}

/* ------------------------------------------------------------------ events */
/** U196/U198: wait for PO cell saves still in flight; false when one failed. */
async function poFlush() {
  const ps = [...(S.poSaves?.values() || [])]; if (!ps.length) return true;
  const r = await Promise.allSettled(ps); if (r.every((x) => x.status === "fulfilled")) return true;
  toast(V("Có ô PO chưa lưu được. Kiểm tra lại số trước khi tiếp tục.", "A PO cell was not saved. Check it before going on.")); return false;
}
async function onClick(e) {
  const t = e.target.closest("button,[data-item],a[data-sup],a[data-jump]"); if (!t) return;
  if (t.dataset.sup) { S.sup = t.dataset.sup; return; }
  if (t.dataset.tab) { S.sup = t.dataset.tab; route(); return; }
  if (t.dataset.poby) { S.poBy = t.dataset.poby; sessionStorage.setItem("po-by", S.poBy); route(); return; }
  if (t.id === "bpolExport") { const X = await loadXlsx(), rows = (S.bList || []).filter((r) => !r.old); const ws = X.utils.aoa_to_sheet([["SKU nệm", "MOQ (pcs)", "Số bộ/kiện", "Mô tả"], ...rows.map((r) => [r.code, r.moq ?? "", r.pcs ?? "", r.name])]); ws["!cols"] = [{ wch: 34 }, { wch: 10 }, { wch: 11 }, { wch: 44 }]; const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "MOQ"); X.writeFile(wb, "MOQ_so_bo_kien.xlsx"); return; }
  if (t.dataset.jump) { e.preventDefault(); $(t.dataset.jump)?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (t.dataset.bundle) { const k = t.dataset.bundle; if (S.bundles.has(k)) S.bundles.delete(k); else S.bundles.add(k); const y = scrollY; route(); scrollTo(0, y); return; }
  if (t.dataset.item) { S.item = t.dataset.item; document.querySelectorAll("tr.sel").forEach((r) => r.classList.remove("sel")); t.classList.add("sel"); renderDetail(); $("detail").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }); return; }
  const plan = () => D().plans.find((p) => p.supplier_id === S.sup);
  try {
    if (t.dataset.fcview) { await loadFcLines(t.dataset.fcview); return; }
    if (t.dataset.fcapprove) { await guarded(t, () => rpc("approve_forecast_version", { p_version_id: t.dataset.fcapprove })); toast("Đã duyệt forecast. MRP lần sau sẽ dùng bản này."); await loadAll(); return; }
    if (t.id === "fcPreview" || t.id === "fcSave") {
      const save = t.id === "fcSave";
      S.fcBusy = save ? "Đang tính và lưu forecast (vài giây)…" : "Đang tính forecast từ dữ liệu bán (vài giây)…"; route();
      try {
        const r = await invokeFn("forecast-run", save ? {} : { dryRun: true });
        if (save) { S.fcPreview = null; toast(`Đã lưu ${r.version_name} (bản nháp). Kiểm tra rồi bấm Duyệt.`); S.fcBusy = null; await loadAll(); if (r.forecastVersionId) await loadFcLines(r.forecastVersionId); return; }
        S.fcPreview = r;
      } finally { S.fcBusy = null; route(); }
      return;
    }
    if (t.id === "impWrite") { await importWrite(); return; }
    if (t.id === "lock" && !(await poFlush())) return;
    if (t.id === "lock") { await guarded(t, () => rpc("lock_supplier_order_plan", { p_plan_id: plan().id })); toast("Đã chốt kế hoạch."); await loadAll(); }
    if (t.id === "unlock") { await guarded(t, () => rpc("unlock_supplier_order_plan", { p_plan_id: plan().id })); toast("Đã mở lại kế hoạch."); await loadAll(); }
    if (t.id === "sent" && !(await poFlush())) return;
    if (t.id === "sent") { if (!confirm(V(`Đánh dấu kế hoạch của ${plan().supplier?.supplier_name || "NCC"} là ĐÃ GỬI NCC? Sau bước này kế hoạch bị khoá hẳn, không mở lại được.`, `Mark the plan of ${plan().supplier?.supplier_name || "this supplier"} as SENT? The plan is then locked for good and cannot be reopened.`))) return; await guarded(t, () => rpc("mark_supplier_order_plan_sent", { p_plan_id: plan().id })); toast("Đã đánh dấu gửi NCC. Kế hoạch được khoá."); await loadAll(); }
    if (t.id === "xl" && !(await poFlush())) return;
    if (t.id === "xl") await guarded(t, () => exportXlsx(plan()));
    if (t.id === "xlGrp" && !(await poFlush())) return;
    if (t.id === "xlGrp") await guarded(t, () => exportGroupXlsx());
    if (t.id === "runBtn") {
      const d = $("f-run").value || todayLocal();
      /* U134: one run at a time — refuse while a run started in the last 15 minutes is still running (also from another tab/user). */
      const busy = (await rest("mrp_run?select=id,started_at,created_at&status=eq.running&order=created_at.desc&limit=1"))[0];
      if (busy && Date.now() - new Date(busy.started_at || busy.created_at).getTime() < 15 * 60000) { toast(V("Đang có một lần chạy MRP chưa xong. Hãy đợi nó xong rồi bấm Tải lại.", "An MRP run is still in progress. Wait for it to finish, then press Reload.")); return; }
      let res = null; await guarded(t, async () => { toast("Đang chạy MRP…"); res = await invokeFn("mrp-run", { runDate: d }); });
      toast(runWarn(res) || "Đã chạy xong MRP."); await loadAll();
      window.dispatchEvent(new CustomEvent("plan-run-finished")); /* the MRP screen's MPS / demand steps re-read the new run */
    }
  } catch (err) { toast(friendly(err)); }
}
async function guarded(btn, fn) { btn.disabled = true; try { return await fn(); } finally { btn.disabled = false; } }
function friendly(err) {
  if (err instanceof ApiError && err.status === 401) return "Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.";
  if (err instanceof ApiError && (err.status === 403 || err.code === "42501")) return "Tài khoản này không có quyền thực hiện thao tác này.";
  if (err instanceof ApiError && err.status === 404 && /functions/.test(String(err.message))) return "Chưa cài chức năng chạy MRP trên Supabase.";
  return err && err.message ? err.message : String(err);
}
async function onChange(e) {
  if (e.target.id === "poSup") { S.sup = e.target.value; route(); return; }
  if (e.target.id === "poGrp") { S.poGroup = e.target.value; route(); return; }
  if (e.target.id === "poBy") { S.poBy = e.target.value; sessionStorage.setItem("po-by", S.poBy); route(); return; }
  if (e.target.id === "poPrev") { S.poPrev = e.target.checked; route(); return; }
  if (e.target.id === "poSupGrp") { S.poSupGrp = e.target.value; route(); return; }
  const el = e.target;
  try {
    if (el.id === "impFile") { await importCheck(); return; }
    if (el.id === "bsup") { S.bsup = el.value; S.bimp = null; route(); return; }
    if (el.id === "bpolFile" && el.files?.[0]) { toast(V("Đang nhập file MOQ…", "Importing MOQ file…")); S.bimp = await importBundlePol(el.files[0]); await reloadPlanData(); toast(V(`Đã nhập ${S.bimp.ok} dòng. Chạy lại MRP để cập nhật kế hoạch.`, `Imported ${S.bimp.ok} rows. Run MRP again to update the plan.`)); return; }
    if (el.dataset.bpol) {
      const f = el.dataset.f, v = el.value.trim() === "" ? null : Math.round(Number(el.value));
      if (v != null && !(v > 0)) { toast(V("Nhập số lớn hơn 0, hoặc để trống.", "Enter a number above 0, or leave it empty.")); route(); return; }
      const cur = (D().bundlePol || []).find((r) => r.supplier_id === S.bsup && r.item_id === el.dataset.bpol) || {};
      await saveBundlePol(S.bsup, [{ item_id: el.dataset.bpol, moq_qty: f === "moq_qty" ? v : cur.moq_qty ?? null, pcs_per_bale: f === "pcs_per_bale" ? v : cur.pcs_per_bale ?? null }]);
      await reloadPlanData(); toast(V("Đã lưu. Chạy lại MRP để cập nhật kế hoạch.", "Saved. Run MRP again to update the plan.")); return;
    }
    if (el.id === "impCreate") { if (S.imp) S.imp.createMissing = el.checked; if (S.imp?.parsed) { const f = S.imp; f.busy = "Đang kiểm tra lại…"; route(); try { f.result = await rpc("import_planning_template", { p: f.parsed.payload, p_dry_run: true, p_create_missing_items: !!f.createMissing }); } finally { f.busy = null; route(); } } return; }
    if (["ss-method", "ss-z", "ss-err", "ss-sigma"].includes(el.id)) {
    const lim = { "ss-err": [0, 100], "ss-sigma": [0, 90] }[el.id];
    if (lim && (el.value.trim() === "" || !Number.isFinite(Number(el.value)) || Number(el.value) < lim[0] || Number(el.value) > lim[1])) { toast(V(`Nhập số từ ${lim[0]} đến ${lim[1]}.`, `Enter a number from ${lim[0]} to ${lim[1]}.`)); route(); return; }
    const body = el.id === "ss-method" ? { default_safety_stock_method: el.value || null } : el.id === "ss-z" ? { default_service_z: Number(el.value) } : el.id === "ss-err" ? { default_forecast_error_pct: Number(el.value) } : { default_lead_time_sigma_days: Number(el.value) };
    try {
      await rest("planning_settings?id=eq.true", { method: "PATCH", body, headers: { Prefer: "return=minimal" } });
      Object.assign(D().settings, body); toast("Đã lưu cài đặt tồn an toàn. Chạy lại MRP để áp dụng.");
    } catch (e) { toast(friendly(e)); }
    route(); return;
  }
  if (el.id === "ltOnlyMissing") { S.ltOnlyMissing = el.checked; route(); return; }
    if (el.id === "fcSearch") { S.fcSearch = el.value; route(); return; }
    if (el.dataset.line) {
      const v = Math.max(0, Math.round(Number(el.value) || 0)), id = el.dataset.line;
      let l = null; for (const q of D().plans) { l = (q.lines || []).find((x) => String(x.id) === id); if (l) break; } /* the group view edits lines of any supplier */
      const pr = rest(`supplier_order_plan_line?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: { final_qty: v, updated_at: new Date().toISOString() }, headers: { Prefer: "return=minimal" } });
      S.poSaves = S.poSaves || new Map(); S.poSaves.set(id, pr); /* U196/U198: Excel, Chốt and Gửi wait for this */
      try { await pr; } catch (err) {
        if (S.poSaves.get(id) === pr) S.poSaves.delete(id);
        const old = l ? qtyOf(l) : 0; /* U197: put the saved number back and say so */
        const cur = $("view")?.querySelector(`.po-in[data-line="${CSS.escape(id)}"]`) || el;
        cur.value = String(old); cur.classList.add("po-unsaved"); cur.title = V(`Chưa lưu được (${friendly(err)}). Đã trả về số đã lưu: ${n0(old)}. Nhập lại để thử lại.`, `Not saved (${friendly(err)}). Back to the saved number ${n0(old)}. Type again to retry.`);
        toast(V(`Chưa lưu được số PO, đã trả về ${n0(old)}. ${friendly(err)}`, `PO quantity not saved, back to ${n0(old)}. ${friendly(err)}`)); return;
      }
      if (S.poSaves.get(id) === pr) S.poSaves.delete(id);
      if (l) { l.final_qty = v; S.keepRows.add(String(l.item_id)); }
      S.rev++; try { writeStored("plan", "", S.data); } catch { /* memory only */ } /* U171: the browser copy never shows a qty older than what was saved */
      S.poQDirty = false; toast("Đã lưu số lượng PO."); route();
    }
    if (el.dataset.omode) {
      const mode = el.checked ? "bundle" : "component", s = D().suppliers.find((x) => x.id === el.dataset.omode);
      if (!confirm(V(`${mode === "bundle" ? "Đặt theo bộ (nệm)" : "Đặt theo từng linh kiện"} cho ${s?.supplier_name || "NCC"}? Kế hoạch đổi sau lần chạy MRP tới.`, `${mode === "bundle" ? "Order by set (mattress)" : "Order by part"} for ${s?.supplier_name || "supplier"}? The plan changes at the next MRP run.`))) { el.checked = !el.checked; return; }
      await rest(`suppliers?id=eq.${encodeURIComponent(el.dataset.omode)}`, { method: "PATCH", body: { order_mode: mode }, headers: { Prefer: "return=minimal" } });
      if (s) s.order_mode = mode;
      toast(V("Đã lưu cách đặt hàng. Chạy lại MRP để cập nhật kế hoạch.", "Saved. Run MRP again to update the plan.")); route();
    }
    if (el.dataset.lt) {
      const v = Math.max(0, Math.min(730, Math.round(Number(el.value) || 0)));
      await rest(`suppliers?id=eq.${encodeURIComponent(el.dataset.lt)}`, { method: "PATCH", body: { lead_time_days: v }, headers: { Prefer: "return=minimal" } });
      const s = D().suppliers.find((x) => x.id === el.dataset.lt); if (s) s.lead_time_days = v;
      toast("Đã lưu lead time. Chạy lại MRP để cập nhật kế hoạch."); route();
    }
  } catch (err) { toast(friendly(err)); }
}

/* Excel via SheetJS, loaded only when needed */
// SheetJS from the app bundle (npm "xlsx"), loaded only when needed.
function loadXlsx() { return import("xlsx"); }
async function exportXlsx(p) {
  const X = await loadXlsx();
  const months = planMonths(p), f = firmOf(p);
  const items = new Map(planItems(p).list.map((x) => [x.l.item_id, x]));
  const isBundle = (p.lines || []).some((l) => l.components);
  const head = ["Item", "Supplier item code", "Description", "UOM", "MOQ", isBundle ? "Sets per bale" : "Multiple", ...months.map((m) => `${m.zone === "firm" ? "PO" : "Forecast"} ${m.month}`)];
  const rows = [...items.values()].map(({ l, cells }) => { const pk = packOf(cells); return [l.item?.item_code, l.supplier_item_code || "", l.description || l.item?.item_name || "", l.uom || "", pk?.moqDefaulted ? `${Number(l.moq_qty) || 50} (temporary)` : Number(l.moq_qty) || 0, isBundle ? Number(pk?.pcsPerBale) || "" : Number(l.order_multiple) || 0, ...months.map((m) => (cells[m.month] ? qtyOf(cells[m.month]) : 0))]; });
  const tot = planTotals(p);
  const aoa = [
    ["American Star – Rolling order plan"], ["Supplier", p.supplier?.supplier_name], ["Document", p.doc_no, "Revision", p.revision], ["Issue date", iso(p.issue_date)],
    ["Lead time (days)", Number(p.supplier?.lead_time_days) || 0], ["PO month", f ? f.month : "-", "Order by", f ? f.orderByDate : "-"], [],
    head, ...rows, ["Total qty", "", "", "", "", "", ...tot.map((t) => t.qty)], ["CBM", "", "", "", "", "", ...tot.map((t) => +t.cbm.toFixed(2))],
  ];
  const bt = (p.lines || []).some((l) => l.components) ? bundleTotals(p, months) : null;
  if (bt) { aoa.push(["Bales", "", "", "", "", "", ...bt.map((t) => (t.bales == null ? "n/a" : t.bales || ""))], ["40HC containers", "", "", "", "", "", ...bt.map((t) => (t.cont == null ? "n/a" : t.bales ? +t.cont.toFixed(2) : ""))]); /* U103: blank when nothing to count */ if (bt.some((t) => t.missing)) aoa.push(["Lines without sets per bale (not in containers)", "", "", "", "", "", ...bt.map((t) => t.missing)]); }
  const wb = X.utils.book_new();
  const ws = X.utils.aoa_to_sheet(aoa); ws["!cols"] = [{ wch: 34 }, { wch: 18 }, { wch: 34 }, { wch: 6 }, { wch: 8 }, { wch: 8 }, ...months.map(() => ({ wch: 14 }))];
  X.utils.book_append_sheet(wb, ws, "Order plan");
  /* bundle suppliers: parts per set and per month (qty = set qty × qtyPer, rounded up) */
  const det = [];
  for (const { l, cells } of items.values()) for (const k of compsOf(cells)) det.push([l.item?.item_code, k.itemCode, Number(k.qtyPer) || 0, ...months.map((m) => (cells[m.month] ? Math.round(compQty(cells[m.month], k.qtyPer) * 100) / 100 : 0))]);
  if (det.length) { const wd = X.utils.aoa_to_sheet([["Set (mattress)", "Part", "Qty per set", ...months.map((m) => `${m.zone === "firm" ? "PO" : "Forecast"} ${m.month}`)], ...det]); wd["!cols"] = [{ wch: 34 }, { wch: 30 }, { wch: 10 }, ...months.map(() => ({ wch: 14 }))]; X.utils.book_append_sheet(wb, wd, "Parts detail");
    const pt = partTotals([...items.values()], months), wt = X.utils.aoa_to_sheet([["Part", ...months.map((m) => `${m.zone === "firm" ? "PO" : "Forecast"} ${m.month}`)], ...pt.map((r) => [r.code, ...months.map((m) => r.q[m.month] || 0)])]);
    wt["!cols"] = [{ wch: 30 }, ...months.map(() => ({ wch: 14 }))]; X.utils.book_append_sheet(wb, wt, "Parts total"); }
  const opens = (Array.isArray(p.open_purchases) ? p.open_purchases : []).map((o) => [o.poNumber || o.po_number, o.itemCode || o.item_code, Number(o.openQty ?? o.open_qty) || 0, o.etaDate || o.eta_date, ""]);
  X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([["PO number", "Item", "Open qty", "ETA (our warehouse)", "Supplier confirmed ETA"], ...opens]), "Open POs");
  X.writeFile(wb, `${String(p.supplier?.supplier_name || "Supplier").replace(/[^A-Za-z0-9]+/g, "_")}_RollingOrderPlan_${ym(D().cycle?.cycle_month || todayLocal())}.xlsx`);
}

/* Tooltip */
document.addEventListener("mousemove", (e) => {
  const tip = $("tip"); if (!tip) return; const t = e.target.closest && e.target.closest("[data-t]");
  if (!t) { tip.style.display = "none"; return; }
  const [a, b, c, d] = t.dataset.t.split("|");
  // Built from text nodes: names in data-t never become HTML.
  const B = document.createElement("b"); B.textContent = a;
  tip.replaceChildren(B, document.createTextNode(`${b || ""}${c ? ": " + c : ""}`));
  if (d) { const s = document.createElement("span"); s.className = "muted"; s.textContent = `${V("Tổng tháng", "Month total")}: ${d}`; tip.append(document.createElement("br"), s); }
  tip.style.display = "block"; tip.style.left = Math.min(e.clientX + 14, innerWidth - 290) + "px"; tip.style.top = e.clientY + 14 + "px";
});

/* ------------------------------------------------------------------ routing & boot */
/* ------------------------------------------------------------------ mounted inside the React app (web/src/screens/plan/PlanPage.tsx) */
let ROUTE = "tong-quan", HOST = null;
function route() {
  { const a = document.activeElement, v = HOST && HOST.querySelector("#view"); if (a && a.classList && a.classList.contains("po-in") && v && v.contains(a)) { S.poQDirty = true; return; } } /* U193: never redraw under a PO cell being typed in; redraw on leaving the PO cells */
  const r = TITLES[ROUTE] ? ROUTE : "tong-quan";
  const v = $("view");
  if (!v) return;
  if (S.err) { v.innerHTML = `<div class="inline-error empty-state"><h3>Không tải được dữ liệu</h3><p>${esc(S.err)}</p><button class="secondary" id="retry">Thử lại</button></div>`; $("retry").onclick = () => loadAll(); return; }
  if (!S.data) { v.innerHTML = `<div class="loading"><div class="spin"></div>Đang tải dữ liệu từ Supabase…</div>`; return; }
  try {
    renderRail();
    const g0 = v.querySelector(".po-grid"), keep = g0 && S.lastRoute === r ? { t: g0.scrollTop, l: g0.scrollLeft, key: S.gridKey } : null; /* U178/U184: key of the grid as it was drawn */
    v.innerHTML = { "tong-quan": vOverview, "chay-mrp": vMrp, "ke-hoach-ncc": vPlan, "lead-time": vLt, forecast: vForecast, "nap-du-lieu": vImport }[r]();
    S.lastRoute = r;
    const nk = `${S.poBy}|${S.sup}|${S.poGroup}|${S.poSupGrp}`, g1 = v.querySelector(".po-grid"); if (g1 && keep && keep.key === nk) { g1.scrollTop = keep.t; g1.scrollLeft = keep.l; } S.gridKey = nk;
    if (r === "tong-quan" && D().installed) drawOverviewChart();
    if (r === "chay-mrp" && D().installed && D().run) renderDetail();
  } catch (e) {
    console.error(e); // one bad row must not blank the whole app
    v.innerHTML = `<div class="inline-error empty-state"><h3>Không hiển thị được màn hình này</h3><p>${esc(e instanceof Error ? e.message : String(e))}</p><button class="secondary" id="retry">Tải lại</button></div>`;
    $("retry").onclick = () => loadAll();
  }
}
function srcNote() {
  const src = $("srcNote"), plan = S.data?.plan;
  if (!src || !plan) return;
  const t = new Date(S.loadedAt || Date.now()).toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" });
  src.textContent = `Tải lúc ${t}. ${plan.installed ? (plan.run ? `MRP chạy ${dmy(plan.run.run_date || plan.run.created_at)}.` : "Chưa chạy MRP.") : "Chưa cài dữ liệu hoạch định."}`;
}
/* refresh planning data in place (keeps the current screen) */
async function reloadPlanData() { const r0 = ++S.rev; const plan = await loadPlanning(); if (S.rev !== r0) return; if (S.data) S.data.plan = plan; route(); }
/* Louis 2026-12-28: plan data is kept (memory + browser storage) and reloaded only when a change marker moved
   (rpc planning_data_stamp: new MRP run, plan edits, policies, suppliers, imports…). */
const PLAN_DEPS = ["mrp_run", "mrp_alert", "supplier_order_plan", "supplier_order_plan_line", "supplier_item_policy", "suppliers", "bundle_item_policy", "part_group_default_supplier",
  "forecast_version", "forecast_line", "planning_settings", "bom_imports", "bom_mrp_selections", "production_route", "production_route_item", "part_master_imports", "purchase_order_imports",
  "dashboard_imports", "inventory_import_id", "item_master_n"];
const planStamp = (force) => stampOf(PLAN_DEPS, force).catch(() => "");
async function loadAll() {
  const my = ++S.loadSeq; S.rev++;
  S.err = null; S.data = null; route();
  try {
    if (!S.profile) await loadProfile();
    const [fresh, plan, stamp] = await Promise.all([loadFreshness(), loadPlanning(), planStamp(true)]);
    if (my !== S.loadSeq) return; /* a newer load started: keep its result */
    S.data = { fresh, plan }; S.loadedAt = Date.now(); S.stamp = plan?.partial ? "" : stamp; S.checked = true; S.keepRows = new Set();
    try { if (!S.data.plan?.partial) writeStored("plan", stamp, S.data); } catch { /* not storable: memory only */ }
    srcNote();
  } catch (e) { if (my !== S.loadSeq) return; S.err = friendly(e); }
  route();
  window.dispatchEvent(new CustomEvent("plan-data-loaded"));
}
/* Speed (Louis 2026-12-27): coming back to a plan screen shows the data already loaded at once and refreshes it quietly
   in the background; the screen is redrawn only when the user is not typing in it. */
async function refreshQuiet(force = false) {
  if (S.loading || !S.data) return;
  S.loading = true; setChecking(true);
  const r0 = S.rev, seq = S.loadSeq, wasChecked = S.checked;
  try {
    const stamp = await planStamp(force);
    if (!force && stamp && stamp === S.stamp) { if (!S.checked) { S.checked = true; if (HOST && HOST.isConnected) route(); } return; } /* nothing changed: keep what is shown */
    const [fresh, plan] = await Promise.all([loadFreshness(), loadPlanning()]);
    if (!S.data || S.rev !== r0 || S.loadSeq !== seq) return; /* U117/U118: something was saved or reloaded meanwhile: drop this older read */
    S.data = { ...S.data, fresh, plan }; S.loadedAt = Date.now(); S.stamp = plan?.partial ? "" : stamp; S.checked = true; S.keepRows = new Set();
    try { if (!S.data.plan?.partial) writeStored("plan", stamp, S.data); } catch { /* memory only */ }
    srcNote();
    const a = document.activeElement, v = $("view");
    if (!wasChecked || !(v && a && v.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName))) route(); /* U176: always redraw once the first check ends */
    window.dispatchEvent(new CustomEvent("plan-data-loaded"));
  } catch (e) { if (force || !S.checked) toast(V(`Không kiểm tra được dữ liệu mới (${friendly(e)}). Đang hiện bản đã tải trước đó.`, `Could not check for new data (${friendly(e)}). Showing the data loaded earlier.`)); } finally { S.loading = false; setChecking(false); }
}
function setChecking(on) { const b = HOST && HOST.isConnected ? $("planReload") : null; if (b) { b.textContent = on ? V("Đang kiểm tra…", "Checking…") : V("Tải lại", "Reload"); b.disabled = !!on; } }
export const PLAN_TITLES = TITLES;
/** Renders one plan screen into host; data is loaded once and kept until reloadPlan(). */
export function mountPlan(host, id) {
  ROUTE = id;
  if (HOST !== host) {
    HOST = host;
    host.innerHTML = `<div class="plan-toolbar"><small id="srcNote"></small><button class="secondary" type="button" id="planReload">Tải lại</button></div><div class="rail" id="rail" style="display:none"></div><div id="view"></div><div class="toast" id="toast"></div><div class="tip" id="tip"></div>`;
    $("planReload").onclick = () => (S.data ? refreshQuiet(true) : loadAll());
    $("planReload").title = V("Dữ liệu chỉ tải lại khi có thay đổi. Bấm để tải lại ngay.", "Data reloads only when it changed. Press to reload now.");
    if (S.data) setTimeout(() => void refreshQuiet(), 0); // coming back: show loaded data, reload only if something changed
    const v = $("view");
    v.addEventListener("click", onClick);
    v.addEventListener("change", onChange);
    const poQRun = () => { clearTimeout(S.poQt); S.poQt = 0; const cur = $("view")?.querySelector("#poQ"); if (!cur || document.activeElement !== cur) { S.poQDirty = true; return; } /* U187: never redraw while the user is in a PO cell */ S.poQDirty = false; const pos = cur.selectionStart; route(); const n = $("view")?.querySelector("#poQ"); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch { /* ignore */ } } };
    v.addEventListener("input", (e) => { if (e.target.id !== "poQ" || e.isComposing) return; S.poQ = e.target.value; clearTimeout(S.poQt); S.poQt = setTimeout(poQRun, 250); });
    v.addEventListener("compositionend", (e) => { if (e.target.id !== "poQ") return; S.poQ = e.target.value; clearTimeout(S.poQt); S.poQt = setTimeout(poQRun, 250); }); /* U189: Vietnamese IME */
    v.addEventListener("focusin", (e) => { if (e.target.classList?.contains("po-in") && S.poQt) { clearTimeout(S.poQt); S.poQt = 0; S.poQDirty = true; } });
    v.addEventListener("focusout", (e) => { if (!S.poQDirty || !e.target.classList?.contains("po-in")) return; setTimeout(() => { const a = document.activeElement; if (S.poQDirty && !(a && a.classList?.contains("po-in"))) { S.poQDirty = false; route(); } }, 400); });
    v.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.item) e.target.click(); if (e.key === "Enter" && e.target.classList?.contains("po-in")) { e.preventDefault(); const all = [...$("view").querySelectorAll(".po-in")], i = all.indexOf(e.target); e.target.blur(); if (all[i + 1]) all[i + 1].focus(); } }); /* U199: Enter saves and moves on */
  }
  const sess = readSession();
  if (!S.session || !sess || S.session.user.id !== sess.user.id) { S.session = sess; S.profile = null; S.data = null; }
  if (!S.data && !S.loading) void ensureData();
  else { srcNote(); route(); }
  window.dispatchEvent(new CustomEvent("plan-data-loaded"));
}
/** Design preview only (web/scripts, never called by the app): draws one plan screen from given data, no network. */
export function previewPlan(host, id, plan, roleKey = "admin") {
  ROUTE = id; HOST = host;
  host.innerHTML = `<div class="plan-toolbar"><small id="srcNote"></small><button class="secondary" type="button" id="planReload">Tải lại</button></div><div class="rail" id="rail" style="display:none"></div><div id="view"></div><div class="toast" id="toast"></div><div class="tip" id="tip"></div>`;
  const v = $("view"); v.addEventListener("click", onClick); v.addEventListener("change", onChange);
  S.profile = { role_key: roleKey }; S.data = { fresh: {}, plan }; S.checked = true; S.loadedAt = Date.now();
  route();
}
/** Loads plan data in the background (menu badge) without a screen. */
export function preloadPlan() {
  if (S.data || S.loading) return;
  S.session = readSession(); if (!S.session) return;
  void ensureData();
}
/* First load in this tab: the plan saved in this browser is shown at once (after the profile), then checked for changes. */
async function ensureData() {
  S.loading = true;
  let e = null;
  try { e = await readStored("plan"); } catch { e = null; }
  if (e && e.data && !S.data) {
    try { if (!S.profile) await loadProfile(); } catch { /* shown read-only until the profile loads */ }
    S.data = e.data; S.stamp = e.stamp; S.loadedAt = 0; S.loading = false; S.checked = false;
    if (HOST && HOST.isConnected) { srcNote(); route(); }
    window.dispatchEvent(new CustomEvent("plan-data-loaded"));
    await refreshQuiet();
    return;
  }
  try { await loadAll(); } finally { S.loading = false; }
}
addEventListener("american-star-locale-changed", () => route());
export function reloadPlan() { S.data = null; S.loadedAt = 0; if (HOST && HOST.isConnected) loadAll(); }
/* Imports and BOM selection elsewhere in the app change planning data: drop the cache so the next plan screen reads fresh data. */
addEventListener("planning-data-changed", () => { if (S.data && HOST && HOST.isConnected) void refreshQuiet(); }); /* next visit checks the markers anyway */
/** Overdue supplier PO deadlines, for the menu badge. */
export const planOverdue = () => (S.data?.plan?.installed ? D().plans.filter((p) => deadline(p).k === "over").length : 0);

/** The MRP screen (React, MrpWorkspace) runs MRP from its own button: same checks as the old Chạy MRP view. */
export async function canRunMrp() {
  const sess = readSession(); if (!sess) return false;
  if (!S.session || S.session.user.id !== sess.user.id) { S.session = sess; S.profile = null; }
  if (!S.profile) { try { await loadProfile(); } catch { return false; } }
  return can.edit();
}
/** U288: a new MRP run replaces the draft plans, so PO quantities typed by hand are lost. Count lines edited after the latest run. */
export async function editedPlanLines() {
  const run = (await rest("mrp_run?select=id,completed_at,created_at&status=in.(completed,approved)&order=created_at.desc&limit=1"))[0];
  if (!run) return 0;
  const plans = await rest(`supplier_order_plan?select=id&mrp_run_id=eq.${run.id}&status=eq.draft`);
  if (!plans.length) return 0;
  const after = new Date(Date.parse(run.completed_at || run.created_at) + 60000).toISOString();
  return restCount("supplier_order_plan_line", `&plan_id=in.(${plans.map((p) => p.id).join(",")})&updated_at=gt.${encodeURIComponent(after)}`);
}
/** Confirm text before a run, naming the hand edits it will replace. */
export async function runConfirmText() {
  let n = 0; try { n = await editedPlanLines(); } catch { return V("Không kiểm tra được có số lượng PO nào đã sửa tay hay chưa. Chạy lại MRP sẽ tạo kế hoạch mới và xoá các số đã sửa tay trên màn Purchase Order (nếu có). Vẫn chạy?", "Could not check for PO quantities edited by hand. Running MRP again creates new plans and discards any hand edits on the Purchase Order screen. Run anyway?"); } /* U297 */
  return n ? V(`Chạy lại MRP sẽ tạo kế hoạch đặt hàng mới và XOÁ ${n} số lượng PO đã sửa tay trên màn Purchase Order. Vẫn chạy?`, `Running MRP again creates new order plans and DISCARDS ${n} PO quantities edited by hand on the Purchase Order screen. Run anyway?`) : "";
}
export async function runMrpNow(runDate, forecastVersionId) {
  if (!(await canRunMrp())) throw new Error(V("Tài khoản này không có quyền chạy MRP.", "This account cannot run MRP."));
  const busy = (await rest("mrp_run?select=id,started_at,created_at&status=eq.running&order=created_at.desc&limit=1"))[0];
  if (busy && Date.now() - new Date(busy.started_at || busy.created_at).getTime() < 4 * 60000) throw new Error(V("Đang có một lần chạy MRP chưa xong. Hãy đợi nó xong rồi bấm Tải lại.", "An MRP run is still in progress. Wait for it to finish, then press Reload."));
  let res = null;
  // Louis 2027-01-02: always run on the APPROVED forecast version (the planning cycle may hold an older one)
  let fv = forecastVersionId || "";
  if (!fv) { try { fv = (await approvedForecast())?.id || ""; } catch { fv = ""; } }
  try { res = await invokeFn("mrp-run", fv ? { runDate: runDate || todayLocal(), forecastVersionId: fv } : { runDate: runDate || todayLocal() }); } catch (err) { throw new Error(friendly(err)); }
  S.data = null; S.loadedAt = 0;
  window.dispatchEvent(new CustomEvent("plan-run-finished"));
  return runWarn(res);
}
/** U222: the run finished but could not read actual sales, so maximum stock and "over maximum / needs review" warnings are missing. */
function runWarn(res) {
  const e = res && (res.salesHistoryError || res.data?.salesHistoryError);
  return e ? V(`Đã chạy xong MRP, nhưng không đọc được số bán thực tế (${e}). Tồn tối đa và cảnh báo "vượt tồn tối đa / cần duyệt" của bộ Havas chưa có. Hãy kiểm tra dữ liệu bán hàng rồi chạy lại.`, `MRP finished, but actual sales could not be read (${e}). Maximum stock and the "over maximum / needs review" warnings for Havas sets are missing. Check the sales data and run again.`) : "";
}

/* Louis 2027-01-02: the React "Tổng quan cung ứng" report reads the supplier plans through this summary, so the
   money, deadline and zone rules stay in one place (planTotals, deadline, firmOf). Waits for the first load. */
function snapOf() {
  const P = D();
  if (!P || !P.installed) return { installed: false, run: null, cycle: null, plans: [], alerts: [] };
  const priceOf = new Map((P.policies || []).map((x) => [`${x.supplier_id}|${String(x.item?.item_code || "").toUpperCase()}`, Number(x.unit_cost) || 0]));
  const plans = P.plans.map((p) => {
    const bundle = (P.suppliers || []).some((s) => s.id === p.supplier_id && s.order_mode === "bundle");
    const months = planMonths(p), zoneOf = new Map(months.map((m) => [m.month, m.zone])), f = firmOf(p), dl = deadline(p);
    return {
      id: p.supplier_id, name: p.supplier?.supplier_name || p.supplier?.supplier_code || "", leadTime: Number(p.supplier?.lead_time_days) || 0, status: p.status,
      bundle,
      deadline: { k: dl.k, txt: dl.txt, left: dl.left ?? null }, firm: f ? { month: f.month, orderByDate: f.orderByDate, arrivalDate: f.arrivalDate } : null,
      lines: (p.lines || []).filter((l) => zoneOf.has(ym(l.month)) && qtyOf(l) > 0).map((l) => {
        const comps = Array.isArray(l.components) ? l.components : [], name = l.item?.item_name || "";
        /* U299: a set is priced from its parts; flag sets with no price, some parts without a price, or a set missing its cover / foam box */
        const priced = comps.filter((c) => (priceOf.get(`${p.supplier_id}|${String(c.itemCode || "").toUpperCase()}`) || 0) > 0).length;
        const cost = Number(l.unit_cost) || 0;
        const price = !cost ? "none" : comps.length && priced < comps.length ? "partial" : "ok";
        const hasCover = comps.some((c) => /cover|q-?pad/i.test(c.itemCode || "")), hasBox = comps.some((c) => /foam\s*box/i.test(c.itemCode || ""));
        const incomplete = !!bundle && Array.isArray(l.components) && (!comps.length || !hasCover || (!hasBox && !/foundation/i.test(name))); /* U306: only set lines (components array); parts ordered singly have none */
        return { code: l.item?.item_code || l.item_code || "", name, group: l.item?.part_group || "", month: ym(l.month), zone: zoneOf.get(ym(l.month)), qty: qtyOf(l), cost, val: qtyOf(l) * cost, price, incomplete };
      }),
    };
  });
  const alerts = (P.alerts || []).map((a) => ({ type: a.type, severity: a.severity, code: a.item?.item_code || "", supplier: a.supplier?.supplier_name || "", message: alertText(a.message) }));
  return { installed: true, run: P.run ? { id: P.run.id, runDate: P.run.run_date, completedAt: P.run.completed_at } : null, cycle: P.cycle ? { month: P.cycle.cycle_month, needDay: P.cycle.need_day } : null, plans, alerts };
}
export function planSnapshot(force = false) {
  if (force) { S.session = S.session || readSession(); return loadAll().then(() => { if (S.data?.plan) return snapOf(); throw new Error(S.err || V("Không tải được kế hoạch đặt hàng", "The order plan did not load")); }); } /* U303: Tải lại reads the plans again */
  if (S.data?.plan) return Promise.resolve(snapOf());
  return new Promise((res, rej) => {
    const done = () => { removeEventListener("plan-data-loaded", done); if (S.data?.plan) res(snapOf()); else rej(new Error(S.err || V("Không tải được kế hoạch đặt hàng", "The order plan did not load"))); };
    addEventListener("plan-data-loaded", done);
    if (!S.data && !S.loading) { S.session = S.session || readSession(); if (!S.session) { removeEventListener("plan-data-loaded", done); rej(new Error(V("Chưa đăng nhập", "Not signed in"))); return; } void ensureData(); }
  });
}
