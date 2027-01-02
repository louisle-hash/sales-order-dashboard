// App shell: login, access check, sidebar navigation, filters and screens.
// Same layout and CSS classes as the old app (legacy B2e). Screens not yet ported link back to the old app.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { LoadError, ScreenBoundary, friendlyError } from "./components/ui";
import {
  AlertTriangle, Boxes, BriefcaseBusiness, CircleDollarSign, Database, Earth, ExternalLink, Gauge, Layers, ListPlus, Lock, LogOut,
  Download, Languages, Menu, Factory, Send, PackageSearch, RefreshCw, SlidersHorizontal, TrendingUp, Upload, UserCog, UserRound, Users, X,
  TriangleAlert,
} from "lucide-react";
import Login, { LanguageButtons } from "./components/Login";
import { getLocale, isEn, loc, setLocale, type Locale } from "./lib/i18n";
import FilterBar from "./components/Filters";
import Overview from "./screens/Overview";
import Scorecard from "./screens/Scorecard";
import Geography from "./screens/Geography";
import Matrix from "./screens/Matrix";
const Accounts = lazy(() => import("./screens/Accounts"));
const MasterData = lazy(() => import("./screens/MasterData"));
const ForecastSettings = lazy(() => import("./screens/ForecastSettings"));
const DataManagement = lazy(() => import("./screens/DataManagement"));
import { SUPPLY_MANAGE_ROLES, SUPPLY_READY } from "./screens/supply/roles";
const SupplyArea = lazy(() => import("./screens/supply/SupplyArea"));
const PlanPage = lazy(() => import("./screens/plan/PlanPage"));
const MrpWorkspace = lazy(() => import("./screens/supply/MrpWorkspace"));
const SupplyReport = lazy(() => import("./screens/supply/SupplyReport"));
import { planOverdue, preloadPlan } from "./screens/plan/planModule.js";
import { supplyParts } from "./lib/supplyCommon";
import { num1 } from "./lib/format";
import { consumeAuthRedirect, loadAccess, passwordSetupRequired, signOut, validSession, type Access } from "./lib/supabase";
import { applyFilters, deriveClassification, industryOf, EMPTY_FILTERS, loadPartClasses, loadSales, priorPeriod, type Classification, type Filters, type PartClass, type SalesDataset } from "./lib/sales";
import { AccountPanel, clearPrintSnapshots, makePrintSnapshots, printPage } from "./components/Shell";
import { qualityChecks } from "./screens/DataTabs";
import AiAssistant, { SafeAi } from "./components/AiAssistant";
import { buildAiContext } from "./lib/aiContext";

const OLD_APP = "https://louisle-hash.github.io/sales-order-dashboard/";
type Page = { id: string; vi: string; icon: ComponentType; ready?: boolean; href?: string; acc?: string; hidden?: boolean };
const SECTIONS: { id: string; vi: string; items: Page[] }[] = [
  {
    id: "sales", vi: "Phân tích bán hàng", items: [
      { id: "overview", vi: "Tổng quan điều hành", icon: Gauge, ready: true },
      { id: "sales", ready: true, vi: "Hiệu suất bán hàng", icon: BriefcaseBusiness },
      { id: "customers", ready: true, vi: "Khách hàng", icon: Users },
      { id: "products", ready: true, vi: "Sản phẩm & SKU", icon: PackageSearch },
      { id: "matrix", ready: true, vi: "Ma trận sản phẩm", icon: Boxes },
      { id: "geography", ready: true, vi: "Khu vực & địa điểm", icon: Earth },
    ],
  },
  {
    id: "supply", vi: "Hoạch định cung ứng", items: [
      // One supply-planning section (Louis 2026-12-27). Planning screens come from the supply/ module (PlanPage); the old app's
      // Tổng quan cung ứng, Forecasting and MRP screens are out of the menu (code kept in screens/supply/) because these replace them.
      // `acc` is the page permission that opens it (ids the old app's account screen grants).
      { id: "tong-quan", vi: "Tổng quan cung ứng", icon: Gauge, ready: true, acc: "supplyOverview" },
      { id: "forecast", vi: "Forecast & phê duyệt", icon: TrendingUp, ready: true, acc: "forecasting" },
      // Louis 2026-12-27: warnings are a tab of "Forecast & phê duyệt" (not in the menu); #/forecast-alerts opens that tab
      { id: "forecast-alerts", vi: "Forecast & phê duyệt", icon: TriangleAlert, ready: true, acc: "forecasting", hidden: true },
      // Louis 2026-12-28 06:09: MPS right under Forecast, Purchase Order after Ongoing (both used to be MRP tabs).
      { id: "mps", vi: "MPS", icon: Factory, ready: true, acc: "mrp" },
      { id: "bom", vi: "BOM", icon: ListPlus, ready: true },
      // Louis 2026-12-28: one MRP screen for the whole flow (Forecast → MPS → material demand → MRP → Purchase Order).
      // It replaces Nhu cầu vật tư, Chạy MRP, Kế hoạch đặt hàng NCC, Lead time & chính sách NCC and Nạp dữ liệu MRP (Excel).
      { id: "mrp", vi: "MRP", icon: Layers, ready: true, acc: "mrp" },
      { id: "inventory", vi: "Tồn kho", icon: Boxes, ready: true },
      { id: "ongoing", vi: "Ongoing", icon: RefreshCw, ready: true },
      { id: "purchase-order", vi: "Purchase Order", icon: Send, ready: true, acc: "mrp" },
      { id: "supplierPricing", vi: "Quản lý NCC", icon: CircleDollarSign, ready: true },
    ],
  },
  {
    id: "admin", vi: "Quản trị hệ thống", items: [
      { id: "forecastSettings", ready: true, vi: "Cài đặt Forecast", icon: SlidersHorizontal },
      { id: "masterData", ready: true, vi: "Master Data", icon: ListPlus },
      { id: "dataManagement", ready: true, vi: "Quản trị dữ liệu", icon: Database },
      { id: "accountManagement", ready: true, vi: "Quản trị tài khoản", icon: UserCog },
    ],
  },
];
const PLAN_PAGES = new Set(["forecast"]); // Louis 2027-01-02: Tổng quan cung ứng is the React management report (SupplyReport)
// Old links to screens that left the menu land on their replacement.
const MOVED: Record<string, string> = { "mrp/havas": "tong-quan/havas", supplyOverview: "tong-quan", forecasting: "forecast", planOverview: "tong-quan", planForecast: "forecast",
  demand: "mrp/demand", "chay-mrp": "mrp/demand", planRun: "mrp/demand", "mrp/calc": "mrp/demand", "ke-hoach-ncc": "purchase-order", planSupplier: "purchase-order", "mrp/po": "purchase-order", "mrp/mps": "mps", "lead-time": "mrp/policy", planLeadTime: "mrp/policy", "nap-du-lieu": "mrp/import", planImport: "mrp/import" };
const ALL = SECTIONS.flatMap((s) => s.items);
const SALES_PAGES = new Set(SECTIONS[0].items.map((p) => p.id));

const pageFromHash = () => {
  const p = (location.hash.replace(/^#\/?/, "") || "overview").split("?")[0];
  const to = MOVED[p];
  if (to) { history.replaceState(null, "", `#/${to}`); return to.split("/")[0]; } // old links land on the right MRP tab
  return p.split("/")[0];
};
const ADMIN_PAGES = new Set(["masterData", "forecastSettings", "dataManagement", "accountManagement"]);
const IMPORT_ROLES = new Set(["admin", "sales_admin", "supply_admin", "planner"]);

export interface AppData { sales: SalesDataset; parts: PartClass[]; cls: Classification }

export default function App() {
  const [phase, setPhase] = useState<"boot" | "login" | "app">("boot");
  const [notice, setNotice] = useState("");
  const [access, setAccess] = useState<Access | null>(null);
  const [page, setPage] = useState(pageFromHash);
  const [navOpen, setNavOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [data, setData] = useState<AppData | null>(null);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [reload, setReload] = useState(0);
  const [planOver, setPlanOver] = useState(0);
  useEffect(() => { const f = () => setPlanOver(planOverdue()); addEventListener("plan-data-loaded", f); return () => removeEventListener("plan-data-loaded", f); }, []);

  const [locale, setLoc] = useState<Locale>(getLocale);
  const [aiFilters, setAiFilters] = useState<Filters>(EMPTY_FILTERS);
  const [setupPw, setSetupPw] = useState(false);
  const start = useCallback(async () => {
    try {
      try {
        if (await consumeAuthRedirect()) setPage(pageFromHash());
      } catch (e) {
        setNotice(e instanceof Error ? e.message : String(e));
      }
      const s = await validSession();
      if (!s) { setAccess(null); setSetupPw(false); return setPhase("login"); }
      if (passwordSetupRequired()) { setSetupPw(true); return setPhase("login"); }
      setSetupPw(false);
      const a = await loadAccess(s);
      setAccess((prev) => (prev && JSON.stringify(prev) === JSON.stringify(a) ? prev : a));
      setPhase("app");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
      await signOut();
      setAccess(null);
      setPhase("login");
    }
  }, []);
  useEffect(() => {
    void start();
    // Re-check the session every 30 minutes and when another tab signs in or out (legacy B2e).
    const t = window.setInterval(() => void start(), 1800 * 1000);
    const on = () => void start();
    addEventListener("american-star-auth-changed", on);
    addEventListener("storage", on);
    return () => { clearInterval(t); removeEventListener("american-star-auth-changed", on); removeEventListener("storage", on); };
  }, [start]);
  useEffect(() => {
    const on = () => setPage(pageFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const before = () => { makePrintSnapshots(); document.body.classList.add("printing"); };
    const after = () => { document.body.classList.remove("printing"); clearPrintSnapshots(); };
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => { removeEventListener("beforeprint", before); removeEventListener("afterprint", after); };
  }, []);
  const userId = access?.profile.user_id || "";
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setErr("");
    Promise.all([loadSales((d, t) => alive && setProgress([d, t]), userId), loadPartClasses()])
      .then(([sales, parts]) => { if (alive) setData({ sales, parts, cls: deriveClassification(sales.rows, parts) }); })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)));
    return () => { alive = false; };
  }, [userId, reload]);
  // U30: a category edit on the Forecast screen refreshes the classification used by the sales screens (no full sales reload).
  const refreshParts = useCallback(() => {
    loadPartClasses().then((parts) => setData((d) => (d ? { ...d, parts, cls: deriveClassification(d.sales.rows, parts) } : d))).catch(() => undefined);
  }, []);
  const aiContext = useMemo(() => {
    if (!data) return null;
    const pg = ALL.find((p) => p.id === page) || ALL[0];
    const meta = data.sales.meta;
    return buildAiContext(data.sales.rows, SALES_PAGES.has(pg.id) ? aiFilters : EMPTY_FILTERS, data.cls, { id: pg.id, label: pg.vi }, { revision: data.sales.revision, updatedAt: meta?.imported_at || new Date().toISOString() });
  }, [data, page, aiFilters, locale]);
  const criticalFlags = useMemo(() => (data ? qualityChecks(data.sales.rows).filter((c) => c.sev === "critical").reduce((a, c) => a + c.count, 0) : 0), [data]);

  // U251: the menu scrolls; the open item is kept in view and a fade shows when more items are below
  const navRef = useRef<HTMLElement | null>(null), [navMore, setNavMore] = useState(false);
  const navCheck = useCallback(() => { const n = navRef.current; if (n) setNavMore(n.scrollTop + n.clientHeight < n.scrollHeight - 4); }, []);
  useEffect(() => {
    const t = setTimeout(() => { navRef.current?.querySelector(".nav-item.active")?.scrollIntoView({ block: "nearest" }); navCheck(); }, 50);
    addEventListener("resize", navCheck);
    return () => { clearTimeout(t); removeEventListener("resize", navCheck); };
  }, [page, phase, !!data, navCheck]);
  if (phase === "boot") return <div className="boot"><div className="loader" /><strong>Đang kiểm tra phiên đăng nhập</strong><span>Đang xác thực quyền truy cập với Supabase…</span></div>;
  if (phase === "login" || !access || setupPw) return <Login notice={notice} passwordSetup={setupPw} onPasswordSet={async () => { await signOut(); setSetupPw(false); setAccess(null); setNotice("Mật khẩu đã được tạo. Hãy đăng nhập để vào hệ thống."); setPhase("login"); }} onDone={() => { setNotice(""); setPhase("boot"); void start(); }} />;
  // Louis 2027-01-02 (speed): only the sales screens wait for the sales rows; every other screen opens at once.
  if (!data && !err && SALES_PAGES.has((ALL.find((p) => p.id === page) || ALL[0]).id)) return <div className="boot"><div className="loader" /><strong>Đang đối soát dữ liệu bán hàng</strong><span>{progress[1] ? `Đang tải ${num1.format(progress[0])} / ${num1.format(progress[1])} dòng từ Supabase…` : "Đang đọc file và kiểm tra các cân đối…"}</span></div>;

  const allowed = (id: string) => access.profile.role_key === "admin" || access.pages.includes(ALL.find((p) => p.id === id)?.acc || id);
  const sections = SECTIONS.map((s) => ({ ...s, items: s.items.filter((p) => allowed(p.id) && !p.hidden) })).filter((s) => s.items.length);
  const firstAllowed = sections[0]?.items[0];
  if (sections.some((x) => x.items.some((p) => p.id === "tong-quan"))) setTimeout(preloadPlan, 3000); /* U292: after the open screen has loaded its own data */
  const current = ALL.find((p) => p.id === page) || ALL[0];
  if (!allowed(current.id) && firstAllowed && firstAllowed.id !== current.id) {
    if (firstAllowed.href) location.href = firstAllowed.href; else location.hash = `#/${firstAllowed.id}`;
  }
  const logout = async () => { await signOut(); setAccess(null); setData(null); setAccountOpen(false); setNotice("Bạn đã đăng xuất an toàn."); setPhase("login"); };
  const canImport = IMPORT_ROLES.has(access.profile.role_key);
  const meta = data?.sales.meta;

  return (
    <div className="app-shell">
      <aside className={navOpen ? "sidebar open" : "sidebar"}>
        <div className="brand">
          <img src="logo.png" alt="Logo American Star" />
          <div>
            <strong>SALES &amp; SUPPLY CHAIN</strong>
            <span>AMERICANSTARUS</span>
          </div>
          <button className="icon mobile" aria-label="Đóng điều hướng" onClick={() => setNavOpen(false)}><X /></button>
        </div>
        <nav aria-label="Điều hướng chính" ref={navRef} className={navMore ? "more" : undefined} onScroll={navCheck}>
          {sections.map((s) => (
            <section className="nav-section" key={s.id}>
              <span className="nav-section-label">{s.vi}</span>
              {s.items.map((p) =>
                p.href ? (
                  <a key={p.href} className="nav-item" href={p.href}>
                    <p.icon />
                    <span>{p.vi}</span>
                  </a>
                ) : (
                  <button key={p.id} className={page === p.id || (p.id === "forecast" && page === "forecast-alerts") ? "nav-item active" : "nav-item"} onClick={() => { location.hash = `#/${p.id}`; setNavOpen(false); }}>
                    <p.icon />
                    <span>{p.vi}</span>
                    {p.id === "dataManagement" && criticalFlags > 0 ? <b>{criticalFlags}</b> : null}
                    {p.id === "tong-quan" && planOver > 0 ? <b title="NCC quá hạn đặt PO">{planOver}</b> : null}
                  </button>
                ),
              )}
            </section>
          ))}
        </nav>
        <div className="language-switch">
          <span><Languages />Ngôn ngữ</span>
          <div role="group" aria-label="Chọn ngôn ngữ">
            <LanguageButtons locale={locale} onChange={(l) => { setLocale(l); setLoc(l); }} />
          </div>
        </div>
        <div className="source-card">
          <div className="source-governance">
            <b>PHÒNG SUPPLY CHAIN — AMERICANSTARUS</b>
            <p>Tài liệu chỉ được lưu hành nội bộ</p>
            <em>{isEn() ? "DATA" : "DỮ LIỆU"}: R{data?.sales.revision ?? 0} · {isEn() ? "UPDATED" : "CẬP NHẬT"} {meta ? new Intl.DateTimeFormat(loc(), { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(meta.imported_at)) : "—"}</em>
          </div>
        </div>
      </aside>
      {navOpen && <button className="scrim" aria-label="Đóng điều hướng" onClick={() => setNavOpen(false)} />}
      <main id="main">
        <header className="topbar">
          <button className="icon mobile" aria-label="Mở điều hướng" onClick={() => setNavOpen(true)}><Menu /></button>
          <div>
            <span className="eyebrow">SALES &amp; SUPPLY CHAIN — AMERICANSTARUS</span>
            <h1>{current.vi}</h1>
          </div>
          <div className="top-actions">
            <button className="secondary account-button" onClick={() => setAccountOpen(true)}>
              <UserRound />
              <span>{access.profile.full_name || access.profile.email || "Tài khoản"}</span>
            </button>
            <button className="secondary logout-button" onClick={() => void logout()}>
              <LogOut />
              <span>Đăng xuất</span>
            </button>
            <button className="secondary" onClick={printPage}><Download />In</button>
            <button className="primary" title={canImport ? undefined : "Đăng nhập bằng tài khoản có quyền để nhập dữ liệu"} onClick={() => (canImport ? (location.hash = "#/dataManagement") : setAccountOpen(true))}><Upload />Quản trị dữ liệu</button>
          </div>
        </header>
        {SALES_PAGES.has(current.id) && data && allowed(current.id) ? <SalesArea page={current.id} access={access} data={data} err={err} setErr={setErr} onFilters={setAiFilters} /> : (
          <>
            {err && !(SALES_PAGES.has(current.id) && !data) && <div className="inline-error"><AlertTriangle />{friendlyError(err)}<button onClick={() => setErr("")}>Đóng</button></div>}
            <div className="page-wrap">
              <ScreenBoundary resetKey={current.id}>
              <Suspense fallback={<section className="panel load-wait" aria-busy="true"><span className="psp-spin" /><h2>Đang mở màn hình…</h2></section>}>
              {SALES_PAGES.has(current.id) && !data && err ? (
                <LoadError what="Không tải được dữ liệu bán hàng" error={err} onRetry={() => { setErr(""); setReload((r) => r + 1); }} />
              ) : !allowed(current.id) ? (
                <section className="panel account-access-denied">
                  <Lock />
                  <h2>Tài khoản chưa được cấp màn hình này</h2>
                  <p>Liên hệ quản trị viên để được gắn màn hình báo cáo cần xem.</p>
                </section>
              ) : ADMIN_PAGES.has(current.id) ? (
                <AdminArea page={current.id} access={access} data={data} onSalesImported={() => setReload((r) => r + 1)} onPartsChanged={() => { void supplyParts(true); setReload((r) => r + 1); }} />
              ) : current.id === "forecast" || current.id === "forecast-alerts" ? (
                // Louis 2026-12-27: the old app's Forecasting table only (rule forecast, category per row, Excel, Part analysis, "Duyệt cho MRP").
                <SupplyArea page={current.id === "forecast-alerts" ? "forecastAlerts" : "forecasting"} access={access} salesRows={data?.sales.rows || null} onPartsChanged={refreshParts} />
              ) : current.id === "mrp" || current.id === "mps" || current.id === "purchase-order" ? (
                <MrpWorkspace key={current.id} page={current.id} canEdit={SUPPLY_MANAGE_ROLES.has(access.profile.role_key)} />
              ) : current.id === "tong-quan" ? (
                <SupplyReport />
              ) : PLAN_PAGES.has(current.id) ? (
                <PlanPage id={current.id} />
              ) : SUPPLY_READY.has(current.id) ? (
                <SupplyArea page={current.id} access={access} salesRows={data?.sales.rows || null} />
              ) : (
                <NotYet page={current} />
              )}
              </Suspense>
              </ScreenBoundary>
            </div>
          </>
        )}
      </main>
      {aiContext ? (
        <SafeAi key={`${current.id}-${locale}`}>
          <AiAssistant page={current.acc || current.id} context={aiContext!} />
        </SafeAi>
      ) : null}
      <AccountPanel open={accountOpen} access={access} onClose={() => setAccountOpen(false)} onSignOut={logout} />
    </div>
  );
}

/** Sales screens: filters and the six analysis pages over the shared dataset. */
function SalesArea({ page, access, data, err, setErr, onFilters }: { page: string; access: Access; data: AppData; err: string; setErr: (s: string) => void; onFilters: (f: Filters) => void }) {
  const locked = access.salesPersonScope && access.salesPersonScope !== "*" ? access.salesPersonScope : "";
  const { cls } = data;
  const maps = cls.mappings;
  const [f, setF] = useState<Filters>({ ...EMPTY_FILTERS, salesperson: locked });
  const scoped = useMemo(() => (locked ? data.sales.rows.filter((r) => r.salesPerson === locked) : data.sales.rows), [data, locked]);
  const byIndustry = useMemo(() => (f.industry ? scoped.filter((r) => industryOf(r, maps) === f.industry) : scoped), [scoped, f.industry, maps]);
  const rows = useMemo(() => applyFilters(scoped, f, maps), [scoped, f, maps]);
  const prior = useMemo(() => priorPeriod(scoped, f, maps), [scoped, f, maps]);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));
  useEffect(() => onFilters(f), [f, onFilters]);
  return (
    <>
      <FilterBar rows={byIndustry} f={f} set={set} reset={() => setF({ ...EMPTY_FILTERS, salesperson: locked })} locked={locked} />
      {err && <div className="inline-error"><AlertTriangle />{err}<button onClick={() => setErr("")}>Đóng</button></div>}
      <div className="page-wrap">
        {!data.sales.meta ? (
          <section className="panel"><h2>Chưa có dữ liệu bán hàng</h2><p>Hãy nhập file bán hàng ở màn Quản trị dữ liệu.</p></section>
        ) : (
          <>
            {page === "overview" && <Overview rows={rows} priorRows={prior} mappings={maps} />}
            {page === "sales" && <Scorecard rows={rows} dimension="salesPerson" title="Bảng điểm nhân viên bán hàng" mappings={maps} definitions={cls.definitions} />}
            {page === "customers" && <Scorecard rows={rows} dimension="customer" title="Danh mục khách hàng" mappings={maps} definitions={cls.definitions} />}
            {page === "geography" && <Geography rows={rows} />}
            {page === "matrix" && <Matrix rows={rows} cls={cls} />}
            {page === "products" && <Scorecard rows={rows} dimension="product" title="Hiệu suất sản phẩm" mappings={maps} definitions={cls.definitions} />}
          </>
        )}
      </div>
    </>
  );
}

function NotYet({ page }: { page: Page }) {
  return (
    <section className="panel">
      <div className="panel-head"><div><h2>{page.vi}: đang chuyển sang bản mới</h2><p>Màn này vẫn dùng trên app hiện tại trong lúc chờ chuyển xong.</p></div></div>
      <p>
        <a className="primary" href={`${OLD_APP}`} target="_blank" rel="noreferrer">
          Mở app hiện tại <ExternalLink size={14} />
        </a>
      </p>
    </section>
  );
}

const EDIT_ROLES = ["admin", "supply_admin", "planner"];
/** Admin screens over the shared dataset. */
function AdminArea({ page, access, data, onSalesImported, onPartsChanged }: { page: string; access: Access; data: AppData | null; onSalesImported: () => void; onPartsChanged: () => void }) {
  const salespeople = useMemo(() => (data ? [...new Set(data.sales.rows.map((r) => r.salesPerson).filter(Boolean))].sort() : []), [data]);
  const collections = useMemo(() => (data ? [...new Set(data.parts.map((p) => p.consolidatedProductName).filter(Boolean))].sort((a, b) => a.localeCompare(b)) : []), [data]);
  const canEdit = EDIT_ROLES.includes(access.profile.role_key);
  if (page === "accountManagement") return access.profile.role_key === "admin" ? <Accounts salespeople={salespeople} /> : <section className="panel account-access-denied"><Lock /><h2>Chỉ quản trị hệ thống được dùng màn này</h2></section>;
  if (page === "masterData") return <MasterData canEdit={canEdit} onChanged={onPartsChanged} />;
  if (page === "forecastSettings") return <ForecastSettings canEdit={canEdit} products={collections} salesRows={data?.sales.rows || []} />;
  if (page === "dataManagement") return <DataManagement canImport={IMPORT_ROLES.has(access.profile.role_key)} rows={data?.sales.rows || []} fileName={data?.sales.meta?.file_name || "Chưa có file"} onSalesImported={onSalesImported} onPartsChanged={onPartsChanged} />;
  return null;
}
