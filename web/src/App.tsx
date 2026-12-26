// App shell: login, access check, sidebar navigation, filters and screens.
// Same layout and CSS classes as the old app (legacy B2e). Screens not yet ported link back to the old app.
import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import {
  BarChart3, Boxes, Building2, ClipboardList, Database, Factory, Gauge, Grid3x3, LayoutDashboard, LineChart, LogOut, Map,
  Menu, Package, Settings2, ShieldCheck, Truck, UserCircle, Users, Warehouse, X, ExternalLink, Lock,
} from "lucide-react";
import Login from "./components/Login";
import FilterBar from "./components/Filters";
import Overview from "./screens/Overview";
import Scorecard from "./screens/Scorecard";
import Geography from "./screens/Geography";
import Matrix from "./screens/Matrix";
import Accounts from "./screens/Accounts";
import MasterData from "./screens/MasterData";
import ForecastSettings from "./screens/ForecastSettings";
import DataManagement from "./screens/DataManagement";
import { dmy, num1 } from "./lib/format";
import { loadAccess, signOut, validSession, type Access } from "./lib/supabase";
import { applyFilters, deriveClassification, industryOf, EMPTY_FILTERS, loadPartClasses, loadSales, priorPeriod, type Classification, type Filters, type SalesDataset } from "./lib/sales";

const OLD_APP = "https://louisle-hash.github.io/sales-order-dashboard/";
type Page = { id: string; vi: string; icon: ComponentType; ready?: boolean; href?: string };
const SECTIONS: { id: string; vi: string; items: Page[] }[] = [
  {
    id: "sales", vi: "Phân tích bán hàng", items: [
      { id: "overview", vi: "Tổng quan điều hành", icon: LayoutDashboard, ready: true },
      { id: "sales", ready: true, vi: "Hiệu suất bán hàng", icon: BarChart3 },
      { id: "customers", ready: true, vi: "Khách hàng", icon: Users },
      { id: "products", ready: true, vi: "Sản phẩm & SKU", icon: Package },
      { id: "matrix", ready: true, vi: "Ma trận sản phẩm", icon: Grid3x3 },
      { id: "geography", ready: true, vi: "Khu vực & địa điểm", icon: Map },
    ],
  },
  {
    id: "supply", vi: "Hoạch định cung ứng", items: [
      { id: "supplyOverview", vi: "Tổng quan cung ứng", icon: Gauge, href: "supply/#tong-quan" },
      { id: "forecasting", vi: "Forecast", icon: LineChart, href: "supply/#forecast" },
      { id: "bom", vi: "BOM", icon: Boxes },
      { id: "demand", vi: "Nhu cầu vật tư", icon: Factory },
      { id: "inventory", vi: "Tồn kho & nạp dữ liệu MRP", icon: Warehouse, href: "supply/#nap-du-lieu" },
      { id: "ongoing", vi: "Ongoing", icon: Truck },
      { id: "mrp", vi: "Chạy MRP", icon: ClipboardList, href: "supply/#chay-mrp" },
      { id: "mrp", vi: "Kế hoạch đặt hàng NCC", icon: ClipboardList, href: "supply/#ke-hoach-ncc" },
      { id: "supplierPricing", vi: "Lead time & chính sách NCC", icon: Building2, href: "supply/#lead-time" },
    ],
  },
  {
    id: "admin", vi: "Quản trị hệ thống", items: [
      { id: "masterData", ready: true, vi: "Master Data", icon: Boxes },
      { id: "forecastSettings", ready: true, vi: "Cài đặt Forecast", icon: Settings2 },
      { id: "dataManagement", ready: true, vi: "Quản trị dữ liệu", icon: Database },
      { id: "accountManagement", ready: true, vi: "Quản trị tài khoản", icon: ShieldCheck },
    ],
  },
];
const ALL = SECTIONS.flatMap((s) => s.items);
const SALES_PAGES = new Set(SECTIONS[0].items.map((p) => p.id));

const pageFromHash = () => location.hash.replace(/^#\/?/, "") || "overview";

export default function App() {
  const [phase, setPhase] = useState<"boot" | "login" | "app" | "error">("boot");
  const [notice, setNotice] = useState("");
  const [access, setAccess] = useState<Access | null>(null);
  const [page, setPage] = useState(pageFromHash);
  const [navOpen, setNavOpen] = useState(false);

  const start = useCallback(async () => {
    try {
      const s = await validSession();
      if (!s) return setPhase("login");
      setAccess(await loadAccess(s));
      setPhase("app");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
      await signOut();
      setPhase("login");
    }
  }, []);
  useEffect(() => void start(), [start]);
  useEffect(() => {
    const on = () => setPage(pageFromHash());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  if (phase === "boot") return <div className="boot">Đang kiểm tra phiên đăng nhập…</div>;
  if (phase === "login" || !access) return <Login notice={notice} onDone={() => { setNotice(""); setPhase("boot"); void start(); }} />;

  const allowed = (id: string) => access.profile.role_key === "admin" || access.pages.includes(id);
  const sections = SECTIONS.map((s) => ({ ...s, items: s.items.filter((p) => allowed(p.id)) })).filter((s) => s.items.length);
  const current = ALL.find((p) => p.id === page) || ALL[0];
  const logout = async () => { await signOut(); setAccess(null); setPhase("login"); };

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
        <nav aria-label="Điều hướng chính">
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
                  <button key={p.id} className={page === p.id ? "nav-item active" : "nav-item"} onClick={() => { location.hash = `#/${p.id}`; setNavOpen(false); }}>
                    <p.icon />
                    <span>{p.vi}</span>
                  </button>
                ),
              )}
            </section>
          ))}
        </nav>
        <div className="source-card">
          <div className="source-governance">
            <b>PHÒNG SUPPLY CHAIN — AMERICANSTARUS</b>
            <p>Tài liệu chỉ được lưu hành nội bộ</p>
            <em>BẢN MỚI · ĐANG CHUYỂN TỪNG MÀN</em>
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
            <button className="secondary account-button">
              <UserCircle />
              <span>{access.profile.full_name || access.profile.email || "Tài khoản"}</span>
            </button>
            <button className="secondary logout-button" onClick={() => void logout()}>
              <LogOut />
              <span>Đăng xuất</span>
            </button>
          </div>
        </header>
        {!allowed(current.id) ? (
          <div className="page-wrap">
            <section className="panel account-access-denied">
              <Lock />
              <h2>Tài khoản chưa được cấp màn hình này</h2>
              <p>Liên hệ quản trị viên để được gắn màn hình báo cáo cần xem.</p>
            </section>
          </div>
        ) : SALES_PAGES.has(current.id) && current.ready ? (
          <SalesArea page={current.id} access={access} />
        ) : current.ready ? (
          <div className="page-wrap"><AdminArea page={current.id} access={access} /></div>
        ) : (
          <div className="page-wrap">
            <NotYet page={current} />
          </div>
        )}
      </main>
    </div>
  );
}

/** Loads the latest complete sales import once, then applies filters for the sales screens. */
function SalesArea({ page, access }: { page: string; access: Access }) {
  const locked = access.salesPersonScope && access.salesPersonScope !== "*" ? access.salesPersonScope : "";
  const [data, setData] = useState<SalesDataset | null>(null);
  const [cls, setCls] = useState<Classification>({ mappings: {}, parents: [], definitions: [] });
  const maps = cls.mappings;
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState("");
  const [f, setF] = useState<Filters>({ ...EMPTY_FILTERS, salesperson: locked });
  useEffect(() => {
    let alive = true;
    Promise.all([loadSales((d, t) => alive && setProgress([d, t])), loadPartClasses()])
      .then(([d, parts]) => { if (alive) { setData(d); setCls(deriveClassification(d.rows, parts)); } })
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)));
    return () => { alive = false; };
  }, []);
  const scoped = useMemo(() => (data ? (locked ? data.rows.filter((r) => r.salesPerson === locked) : data.rows) : []), [data, locked]);
  const byIndustry = useMemo(() => (f.industry ? scoped.filter((r) => industryOf(r, maps) === f.industry) : scoped), [scoped, f.industry, maps]);
  const rows = useMemo(() => applyFilters(scoped, f, maps), [scoped, f, maps]);
  const prior = useMemo(() => priorPeriod(scoped, f, maps), [scoped, f, maps]);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((x) => ({ ...x, [k]: v }));

  if (err) return <div className="page-wrap"><div className="inline-error">Không tải được dữ liệu bán hàng: {err}</div></div>;
  if (!data)
    return (
      <div className="page-wrap">
        <section className="panel">
          <h2>Đang tải dữ liệu bán hàng từ Supabase…</h2>
          <p>{progress[1] ? `${num1.format(progress[0])} / ${num1.format(progress[1])} dòng` : "Đang đọc lần nhập mới nhất…"}</p>
        </section>
      </div>
    );
  if (!data.meta) return <div className="page-wrap"><section className="panel"><h2>Chưa có dữ liệu bán hàng</h2><p>Hãy nhập file bán hàng ở màn Quản trị dữ liệu của app cũ.</p></section></div>;
  return (
    <>
      <FilterBar rows={byIndustry} f={f} set={set} reset={() => setF({ ...EMPTY_FILTERS, salesperson: locked })} locked={locked} />
      <div className="page-wrap">
        <p className="data-freshness-note">
          Dữ liệu: {data.meta.file_name} · {num1.format(data.rows.length)} dòng · đến ngày {dmy(data.meta.data_through_date)} · nhập lúc {dmy(data.meta.imported_at)}
        </p>
        {page === "overview" && <Overview rows={rows} priorRows={prior} mappings={maps} />}
        {page === "sales" && <Scorecard rows={rows} dimension="salesPerson" title="Bảng điểm nhân viên bán hàng" mappings={maps} definitions={cls?.definitions} />}
        {page === "customers" && <Scorecard rows={rows} dimension="customer" title="Danh mục khách hàng" mappings={maps} definitions={cls?.definitions} />}
        {page === "geography" && <Geography rows={rows} />}
        {page === "matrix" && <Matrix rows={rows} cls={cls} />}
        {page === "products" && <Scorecard rows={rows} dimension="product" title="Hiệu suất sản phẩm" mappings={maps} definitions={cls?.definitions} />}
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
/** Admin screens. Sales-derived pick lists (salespeople, products) come from the latest sales import, loaded on demand. */
function AdminArea({ page, access }: { page: string; access: Access }) {
  const [lists, setLists] = useState<{ salespeople: string[]; products: string[] }>({ salespeople: [], products: [] });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (page !== "accountManagement" && page !== "forecastSettings") return;
    let alive = true;
    Promise.all([loadSales(), loadPartClasses()]).then(([d, parts]) => {
      if (!alive) return;
      const collections = parts.map((p) => p.consolidatedProductName).filter(Boolean);
      setLists({ salespeople: [...new Set(d.rows.map((r) => r.salesPerson).filter(Boolean))].sort(), products: [...new Set(collections)].sort((a, b) => a.localeCompare(b)) });
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [page, tick]);
  const canEdit = EDIT_ROLES.includes(access.profile.role_key);
  if (page === "accountManagement") return access.profile.role_key === "admin" ? <Accounts salespeople={lists.salespeople} /> : <section className="panel account-access-denied"><Lock /><h2>Chỉ quản trị hệ thống được dùng màn này</h2></section>;
  if (page === "masterData") return <MasterData canEdit={canEdit} />;
  if (page === "forecastSettings") return <ForecastSettings canEdit={canEdit} products={lists.products} />;
  if (page === "dataManagement") return <DataManagement canImport={canEdit || access.profile.role_key === "sales_admin"} onSalesImported={() => setTick((t) => t + 1)} />;
  return null;
}
