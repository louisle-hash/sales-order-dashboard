// Cài đặt Forecast: 1:1 port of legacy E2e/C2e (seasonality table with actual references z0e, history mappings, plain-language formula).
// Stored in dashboard_shared_config.forecast_settings; the forecast-run Edge Function reads monthlyFactors from there.
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Calculator, CircleCheck, CloudUpload, Copy, Plus, RefreshCw, Save, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { api, readSession, rest } from "../lib/supabase";
import { rowDate, type SalesRow } from "../lib/sales";
import { loadPartMaster, modelFromPart, type PartRow } from "../lib/partMaster";
import { isEn, loc, monShort } from "../lib/i18n";

const DEFAULT = [1, 1, 1.6, 0.81, 0.99, 1, 1.08, 1.06, 0.91, 0.85, 1.2, 1];
interface Mapping { targetProduct: string; sourceProduct: string }
interface Settings { monthlyFactors: number[]; historyMappings: Mapping[]; updatedAt?: string }
const tidy = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");
const f1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const f2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const normPn = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").replace(/\s*&\s*/g, "&").toUpperCase();

/** Legacy _m + wde: sanitise stored settings. */
function normalise(s: any): Settings {
  const raw: unknown[] = Array.isArray(s?.monthlyFactors) ? s.monthlyFactors : Array.isArray(s?.monthly_factors) ? s.monthly_factors : [];
  const maps = new Map<string, Mapping>();
  for (const m of Array.isArray(s?.historyMappings ?? s?.history_mappings) ? s.historyMappings ?? s.history_mappings : []) {
    if (!m || typeof m !== "object") continue;
    const t = tidy(m.targetProduct ?? m.target_product), src = tidy(m.sourceProduct ?? m.source_product);
    if (t && src && t.localeCompare(src, undefined, { sensitivity: "base" }) !== 0) maps.set(t.toLocaleUpperCase(), { targetProduct: t, sourceProduct: src });
  }
  return {
    monthlyFactors: DEFAULT.map((d, i) => { const v = Number(raw[i]); return Number.isFinite(v) && v >= 0 && v <= 5 ? v : d; }),
    historyMappings: [...maps.values()],
    updatedAt: typeof s?.updatedAt === "string" ? s.updatedAt : typeof s?.updated_at === "string" ? s.updated_at : undefined,
  };
}

interface MonthRef { month: number; priorQty: number; currentQty: number; priorOrders: number; currentOrders: number; priorQtyRatio: number | null; currentQtyRatio: number | null; priorOrderRatio: number | null; currentOrderRatio: number | null }
/** Legacy z0e + L0e: actual qty and SO count per month for forecast-enabled parts, and month-over-month ratios. */
function seasonality(rows: SalesRow[], parts: PartRow[], now = new Date()) {
  const thisMonth = ym(now);
  const cutoff = rows.reduce((best, r) => { const d = rowDate(r); if (!d || (r.shippedQty === 0 && r.revenue === 0)) return best; const m = ym(d); return m <= thisMonth && m > best ? m : best; }, "") || thisMonth;
  const cur = Number(cutoff.slice(0, 4)), prev = cur - 1;
  const byPart = new Map<string, PartRow>(), byNorm = new Map<string, PartRow | null>(), byDesc = new Map<string, PartRow | null>();
  for (const p of parts) {
    byPart.set(p.partNumber, p);
    const n = normPn(p.partNumber); byNorm.set(n, byNorm.has(n) ? null : p);
    const d = normPn(p.description); if (d) byDesc.set(d, byDesc.has(d) ? null : p);
  }
  const resolve = (product: string, desc: string) => byPart.get(product) || byNorm.get(normPn(product)) || byDesc.get(normPn(product)) || byDesc.get(normPn(desc)) || null;
  const enabled = new Set(parts.filter((p) => p.isActive && p.forecastEnabled && p.lifecycleStatus !== "death").map((p) => normPn(p.partNumber)));
  const qty = new Map<string, number>(), sos = new Map<string, Set<string>>();
  for (const r of rows) {
    const d = rowDate(r);
    if (!d || (r.shippedQty === 0 && r.revenue === 0)) continue;
    const m = ym(d);
    if (m > cutoff) continue;
    const p = resolve(r.product, r.description);
    if (!p || !enabled.has(normPn(p.partNumber))) continue;
    qty.set(m, (qty.get(m) || 0) + r.shippedQty);
    const s = sos.get(m) || new Set<string>(); s.add(r.so || `ROW-${r.sourceRow}`); sos.set(m, s);
  }
  const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  const q = (y: number, m: number) => qty.get(key(y, m)) || 0, o = (y: number, m: number) => sos.get(key(y, m))?.size || 0;
  const ratio = (y: number, m: number, fn: (y: number, m: number) => number) => { const a = fn(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1), b = fn(y, m); return a > 0 && b > 0 ? b / a : null; };
  const months: MonthRef[] = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1;
    return { month: m, priorQty: q(prev, m), currentQty: q(cur, m), priorOrders: o(prev, m), currentOrders: o(cur, m), priorQtyRatio: ratio(prev, m, q), currentQtyRatio: ratio(cur, m, q), priorOrderRatio: ratio(prev, m, o), currentOrderRatio: ratio(cur, m, o) };
  });
  return { cutoffMonth: cutoff, currentYear: cur, priorYear: prev, months };
}

export default function ForecastSettings({ canEdit, salesRows }: { canEdit: boolean; products?: string[]; salesRows: SalesRow[] }) {
  const [settings, setSettings] = useState<Settings>({ monthlyFactors: [...DEFAULT], historyMappings: [] });
  const [draft, setDraft] = useState<Settings>(settings);
  const [parts, setParts] = useState<PartRow[]>([]);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  useEffect(() => {
    rest<{ forecast_settings: any; updated_at: string }[]>("dashboard_shared_config?select=forecast_settings,updated_at&id=eq.product-classification&limit=1")
      .then((r) => { const s = normalise(r[0]?.forecast_settings); setSettings({ ...s, updatedAt: r[0]?.updated_at || s.updatedAt }); })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Không thể tải cài đặt Forecast."));
    loadPartMaster().then((r) => setParts(r.rows)).catch(() => setParts([]));
  }, []);
  useEffect(() => setDraft({ ...settings, monthlyFactors: [...settings.monthlyFactors], historyMappings: settings.historyMappings.map((m) => ({ ...m })) }), [settings]);

  const ref = useMemo(() => seasonality(salesRows, parts), [salesRows, parts]);
  const products = useMemo(() => {
    const m = new Map<string, { name: string; collection: string; target: boolean }>();
    for (const p of parts) {
      const name = p.productModelName || modelFromPart(p.partNumber) || modelFromPart(p.description) || p.consolidatedProductName || p.partNumber;
      const k = name.toLocaleUpperCase(), prev = m.get(k);
      m.set(k, { name, collection: p.consolidatedProductName || prev?.collection || "—", target: !!(prev?.target || (p.isActive && p.forecastEnabled && p.lifecycleStatus !== "death")) });
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  }, [parts]);
  const targets = products.filter((p) => p.target);
  const allNames = new Set(products.map((p) => p.name)), targetNames = new Set(targets.map((p) => p.name));
  const usedTargets = new Set(draft.historyMappings.map((m) => m.targetProduct));

  const setFactor = (i: number, v: string) => {
    const n = Number(v);
    setDraft((d) => ({ ...d, monthlyFactors: d.monthlyFactors.map((x, k) => (k === i && Number.isFinite(n) ? Math.min(Math.max(n, 0), 5) : x)) }));
    setMsg("");
  };
  const copyYear = (which: "prior" | "current") => {
    setDraft((d) => ({ ...d, monthlyFactors: d.monthlyFactors.map((x, i) => { const v = which === "prior" ? ref.months[i].priorOrderRatio : ref.months[i].currentOrderRatio; return v == null ? x : Number(v.toFixed(2)); }) }));
    setMsg("Đã sao chép hệ số có dữ liệu vào bản nháp. Nhấn Lưu để áp dụng.");
  };
  const setMap = (i: number, patch: Partial<Mapping>) => { setDraft((d) => ({ ...d, historyMappings: d.historyMappings.map((m, k) => (k === i ? { ...m, ...patch } : m)) })); setMsg(""); };
  const save = async () => {
    if (draft.historyMappings.some((m) => !m.targetProduct || !m.sourceProduct)) return setMsg("Hãy chọn đủ sản phẩm mới và sản phẩm lịch sử trước khi lưu.");
    if (draft.historyMappings.some((m) => !targetNames.has(m.targetProduct) || !allNames.has(m.sourceProduct))) return setMsg("Hãy chọn sản phẩm trong danh sách gợi ý sau khi tìm kiếm.");
    setBusy(true); setMsg("");
    try {
      const n = normalise(draft), at = new Date().toISOString();
      await api("/rest/v1/dashboard_shared_config?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: { id: "product-classification", forecast_settings: { monthlyFactors: n.monthlyFactors, historyMappings: n.historyMappings, updatedAt: at }, updated_by: readSession()?.user.id, updated_at: at },
      });
      setSettings({ ...n, updatedAt: at });
      setMsg("Đã lưu hệ số mùa vụ và nguồn lịch sử sản phẩm lên Supabase.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Không thể lưu cấu hình Forecast.");
    } finally { setBusy(false); }
  };
  const r2 = (v: number | null) => (v == null ? "—" : f2.format(v));
  const lock = !canEdit || busy;
  const err = loadError;

  return (
    <div className="forecast-settings-page">
      <section className="forecast-settings-hero">
        <div>
          <span>QUẢN TRỊ NHU CẦU</span>
          <h2>Cài đặt tính Forecast</h2>
          <p>Điều chỉnh hệ số mùa vụ dùng chung cho toàn hệ thống. Forecast được tính theo Product Model rồi phân bổ xuống từng Part/size.</p>
        </div>
        <div className="forecast-settings-cloud">
          <CloudUpload />
          <div><small>SUPABASE</small><strong>{settings.updatedAt ? new Date(settings.updatedAt).toLocaleString(loc()) : "Cấu hình mặc định"}</strong></div>
        </div>
      </section>

      <section className="seasonality-card">
        <header>
          <div><span>HỆ SỐ MÙA VỤ THEO THÁNG</span><h3>Thông số đang dùng và dữ liệu tham khảo</h3></div>
          <div className="seasonality-actions">
            <button type="button" onClick={() => copyYear("prior")} disabled={lock}><Copy /> {`Sao chép ${ref.priorYear}`}</button>
            <button type="button" onClick={() => copyYear("current")} disabled={lock}><Copy /> {`Sao chép ${ref.currentYear}`}</button>
            <button type="button" onClick={() => setDraft((d) => ({ ...d, monthlyFactors: [...DEFAULT] }))} disabled={lock}><RefreshCw /> Mặc định</button>
            <button className="primary" type="button" onClick={() => void save()} disabled={lock}><Save /> {busy ? "Đang lưu…" : "Lưu cấu hình"}</button>
          </div>
        </header>
        <div className="seasonality-scroll">
          <table>
            <thead><tr><th>Chỉ tiêu</th>{DEFAULT.map((_, i) => <th key={i}>{isEn() ? monShort(i + 1) : `T${i + 1}`}</th>)}</tr></thead>
            <tbody>
              <tr className="seasonality-input-row">
                <th><SlidersHorizontal /><span>Hệ số đang cài đặt</span></th>
                {draft.monthlyFactors.map((v, i) => <td key={i}><input aria-label={`${monShort(i + 1)} factor`} type="number" min={0} max={5} step={0.01} value={v} disabled={!canEdit} onChange={(e) => setFactor(i, e.target.value)} /></td>)}
              </tr>
              <tr><th><span>{`Mùa vụ theo SO ${ref.priorYear}`}</span><small>Số SO tháng này ÷ tháng trước</small></th>{ref.months.map((m) => <td key={m.month}><strong>{r2(m.priorOrderRatio)}</strong></td>)}</tr>
              <tr className="seasonality-qty-row"><th>{isEn() ? `${ref.priorYear} actual SO` : `Actual SO ${ref.priorYear}`}</th>{ref.months.map((m) => <td key={m.month}>{f1.format(m.priorOrders)}</td>)}</tr>
              <tr><th><span>{`Mùa vụ theo Qty ${ref.priorYear}`}</span><small>Qty tháng này ÷ tháng trước</small></th>{ref.months.map((m) => <td key={m.month}><strong>{r2(m.priorQtyRatio)}</strong></td>)}</tr>
              <tr className="seasonality-qty-row"><th>{isEn() ? `${ref.priorYear} actual qty` : `Actual Qty ${ref.priorYear}`}</th>{ref.months.map((m) => <td key={m.month}>{f1.format(m.priorQty)}</td>)}</tr>
              <tr><th><span>{`Mùa vụ theo SO ${ref.currentYear}`}</span><small>{`Dữ liệu đến ${ref.cutoffMonth}`}</small></th>{ref.months.map((m) => <td key={m.month} className={m.currentOrderRatio == null ? "future" : ""}><strong>{r2(m.currentOrderRatio)}</strong></td>)}</tr>
              <tr className="seasonality-qty-row"><th>{isEn() ? `${ref.currentYear} actual SO` : `Actual SO ${ref.currentYear}`}</th>{ref.months.map((m) => <td key={m.month} className={m.currentOrders ? "" : "future"}>{m.currentOrders ? f1.format(m.currentOrders) : "—"}</td>)}</tr>
              <tr><th><span>{`Mùa vụ theo Qty ${ref.currentYear}`}</span><small>{`Dữ liệu đến ${ref.cutoffMonth}`}</small></th>{ref.months.map((m) => <td key={m.month} className={m.currentQtyRatio == null ? "future" : ""}><strong>{r2(m.currentQtyRatio)}</strong></td>)}</tr>
              <tr className="seasonality-qty-row"><th>{isEn() ? `${ref.currentYear} actual qty` : `Actual Qty ${ref.currentYear}`}</th>{ref.months.map((m) => <td key={m.month} className={m.currentQty ? "" : "future"}>{m.currentQty ? f1.format(m.currentQty) : "—"}</td>)}</tr>
            </tbody>
          </table>
        </div>
        {(msg || err) && <div className={`seasonality-message${err ? " error" : ""}`}>{err ? <RefreshCw /> : <CircleCheck />}{err || msg}</div>}
        {!canEdit && <p className="seasonality-readonly">Bạn đang có quyền xem. Admin, Supply Admin hoặc Planner mới được thay đổi cấu hình.</p>}
      </section>

      <section className="forecast-history-card">
        <header>
          <div>
            <span>PRODUCT MASTER · NGUỒN LỊCH SỬ</span>
            <h3>Sản phẩm mới dùng lịch sử của sản phẩm thay thế</h3>
            <p>Cài đặt ở cấp Product Model, không phải Collection. Hệ thống tự ghép đúng size tương ứng khi tính tỷ trọng và ASP.</p>
          </div>
          <button type="button" disabled={lock} onClick={() => { setDraft((d) => ({ ...d, historyMappings: [...d.historyMappings, { targetProduct: "", sourceProduct: "" }] })); setMsg(""); }}><Plus />Thêm ánh xạ</button>
        </header>
        <div className="forecast-history-rule">
          <strong>Ví dụ:</strong><span>PRESIDENTIAL 2.0 LUX 14"</span><ArrowRight /><span>PRESIDENTIAL LUX 14"</span>
          <small>Forecast vẫn được xuất cho Part Number của sản phẩm mới.</small>
        </div>
        {draft.historyMappings.length ? (
          <div className="forecast-history-list">
            {draft.historyMappings.map((m, i) => (
              <div className="forecast-history-row" key={i}>
                <label>
                  <span>SẢN PHẨM MỚI / SẢN PHẨM NHẬN FORECAST</span>
                  <div className="forecast-history-combobox">
                    <Search aria-hidden="true" />
                    <input type="search" list={`forecast-target-products-${i}`} value={m.targetProduct} placeholder="Gõ để tìm sản phẩm mới…" disabled={!canEdit} onChange={(e) => setMap(i, { targetProduct: e.target.value })} />
                    <datalist id={`forecast-target-products-${i}`}>{targets.filter((p) => p.name === m.targetProduct || !usedTargets.has(p.name)).map((p) => <option key={p.name} value={p.name} label={p.collection} />)}</datalist>
                  </div>
                </label>
                <ArrowRight className="forecast-history-arrow" />
                <label>
                  <span>SẢN PHẨM CUNG CẤP LỊCH SỬ SALE</span>
                  <div className="forecast-history-combobox">
                    <Search aria-hidden="true" />
                    <input type="search" list={`forecast-source-products-${i}`} value={m.sourceProduct} placeholder="Gõ để tìm sản phẩm lịch sử…" disabled={!canEdit} onChange={(e) => setMap(i, { sourceProduct: e.target.value })} />
                    <datalist id={`forecast-source-products-${i}`}>{products.filter((p) => p.name !== m.targetProduct).map((p) => <option key={p.name} value={p.name} label={p.collection} />)}</datalist>
                  </div>
                </label>
                <button type="button" className="forecast-history-delete" aria-label="Xoá ánh xạ" title="Xoá ánh xạ" disabled={!canEdit} onClick={() => { setDraft((d) => ({ ...d, historyMappings: d.historyMappings.filter((_, k) => k !== i) })); setMsg(""); }}><Trash2 /></button>
              </div>
            ))}
          </div>
        ) : (
          <div className="forecast-history-empty">Chưa có sản phẩm nào mượn lịch sử. Mặc định mỗi sản phẩm dùng lịch sử bán của chính nó.</div>
        )}
        <footer>Quy tắc được lưu chung trên Supabase. Mapping chỉ thay nguồn dữ liệu tính baseline, tỷ trọng size và ASP; Actual của sản phẩm mới vẫn là Actual thật của chính sản phẩm đó.</footer>
      </section>

      <section className="forecast-formula-card">
        <header><Calculator /><div><span>CÁCH TÍNH DỄ HIỂU</span><h3>Từ Product Model xuống từng Part/size</h3></div></header>
        <div className="forecast-formula-flow">
          <article><b>01</b><strong>Lấy mức bán nền</strong><p>Bình thường dùng tháng chốt của chính Product Model. Nếu có mapping thay thế, dùng bình quân 3 tháng gần nhất của Product Model lịch sử.</p></article>
          <article><b>02</b><strong>Tính tỷ trọng Part/size</strong><p>Actual lũy kế của Part từ đầu năm ÷ Actual lũy kế của Product Model.</p></article>
          <article><b>03</b><strong>Nhân hệ số tháng</strong><p>Hệ số trên bảng cài đặt phản ánh tháng cao điểm hoặc thấp điểm.</p></article>
          <article><b>04</b><strong>Ra Forecast Part</strong><p>Qty được làm tròn lên thành số nguyên, sau đó nhân ASP gần nhất để ra doanh thu dự kiến.</p></article>
        </div>
        <div className="forecast-equation">
          <span>CÔNG THỨC</span>
          <strong>Forecast Part = Actual tháng chốt Product Model × Tỷ trọng Part YTD × Hệ số mùa vụ</strong>
          <small>Kết quả Qty luôn làm tròn lên</small>
        </div>
        <div className="forecast-example">
          <div><span>VÍ DỤ THEO FILE EXCEL</span><strong>ECOFLEX 10 · TWIN</strong></div>
          <div className="forecast-example-numbers">
            <span><small>Actual Product Model tháng chốt</small><b>21</b></span><i>×</i>
            <span><small>Tỷ trọng Part YTD</small><b>20 ÷ 88</b></span><i>×</i>
            <span><small>Hệ số tháng</small><b>0.81</b></span><i>=</i>
            <span className="result"><small>3.87 → làm tròn lên</small><b>4</b></span>
          </div>
        </div>
        <footer>Sản phẩm không mapping: nếu tháng chốt không có bán, hệ thống dùng bình quân tối đa 3 tháng có bán gần nhất. Sản phẩm có mapping: baseline lấy bình quân 3 tháng gần nhất của sản phẩm lịch sử; tỷ trọng và ASP được ghép theo đúng size. Nếu YTD chưa có dữ liệu, tỷ trọng chuyển sang 12 tháng gần nhất; nếu vẫn chưa có, chia đều cho các Part trong Product Model.</footer>
      </section>
    </div>
  );
}
