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

interface MonthRef { month: number; priorQty: number; currentQty: number; priorIndex: number | null; currentIndex: number | null; partial: boolean }
/** Actual qty per month for forecast-enabled parts (legacy z0e filter) and its seasonal index on the same basis as the
 *  configured factor: month qty ÷ previous month qty (Louis 2026-12-27: factors are growth vs the previous month, as in his Excel).
 *  A partial last month is scaled to a full month and marked. */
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
  const qty = new Map<string, number>();
  let lastDay = 0;
  for (const r of rows) {
    const d = rowDate(r);
    if (!d || (r.shippedQty === 0 && r.revenue === 0)) continue;
    const m = ym(d);
    if (m > cutoff) continue;
    const p = resolve(r.product, r.description);
    if (!p || !enabled.has(normPn(p.partNumber))) continue;
    qty.set(m, (qty.get(m) || 0) + r.shippedQty);
    if (m === cutoff) lastDay = Math.max(lastDay, d.getDate());
  }
  const key = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
  const q = (y: number, m: number) => qty.get(key(y, m)) || 0;
  const cm = Number(cutoff.slice(5, 7)), dim = new Date(cur, cm, 0).getDate(), partial = cutoff === thisMonth && lastDay > 0 && lastDay < dim; // only the month still running is partial
  // Louis 2026-12-27 (Excel rule): factors are growth vs the PREVIOUS month, so actual is shown the same way: month qty ÷ previous month qty.
  const prevQ = (y: number, m: number) => (m === 1 ? q(y - 1, 12) : q(y, m - 1));
  const ap = 0, ac = 0;
  const months: MonthRef[] = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1, isPartial = partial && m === cm, cq = isPartial ? (q(cur, m) * dim) / lastDay : q(cur, m);
    return { month: m, priorQty: q(prev, m), currentQty: q(cur, m), priorIndex: q(prev, m) > 0 && prevQ(prev, m) > 0 ? q(prev, m) / prevQ(prev, m) : null,
      currentIndex: m <= cm && cq > 0 && prevQ(cur, m) > 0 ? cq / prevQ(cur, m) : null, partial: isPartial };
  });
  return { cutoffMonth: cutoff, lastDate: lastDay ? `${String(lastDay).padStart(2, "0")}/${String(cm).padStart(2, "0")}/${cur}` : "", partialMonth: partial ? cm : 0, priorAvg: ap, currentAvg: ac, currentYear: cur, priorYear: prev, months };
}

const V = (vi: string, en: string) => (isEn() ? en : vi);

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
    setDraft((d) => ({ ...d, monthlyFactors: d.monthlyFactors.map((x, i) => { const v = which === "prior" ? ref.months[i].priorIndex : ref.months[i].partial ? null : ref.months[i].currentIndex; /* never copy the scaled partial month */ return v == null ? x : Number(v.toFixed(2)); }) }));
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
              {([["prior", ref.priorYear, ref.priorAvg], ["current", ref.currentYear, ref.currentAvg]] as const).map(([w, y, av]) => (
                <tr key={w}>
                  <th><span>{isEn() ? `${y} actual seasonality` : `Mùa vụ thực tế ${y}`}</span><small>{w === "current" && ref.lastDate ? (isEn() ? `Qty ÷ previous month · data to ${ref.lastDate}` : `Qty ÷ tháng trước · dữ liệu đến ${ref.lastDate}`) : (isEn() ? "Qty ÷ previous month" : "Qty tháng ÷ Qty tháng trước")}</small></th>
                  {ref.months.map((m, i) => {
                    const v = w === "prior" ? m.priorIndex : m.currentIndex, q = w === "prior" ? m.priorQty : m.currentQty, part = w === "current" && m.partial;
                    const off = v != null && Math.round(Math.abs(v - (draft.monthlyFactors[i] ?? 1)) * 100) >= 20;
                    const pq = i === 0 ? (w === "prior" ? null : ref.months[11].priorQty) : (w === "prior" ? ref.months[i - 1].priorQty : ref.months[i - 1].currentQty); void av;
                    const tip = v == null ? "" : `Qty ${f1.format(q)} · ${isEn() ? "previous month" : "tháng trước"} ${pq == null ? "—" : f1.format(pq)}${part ? (isEn() ? ` · partial month, scaled to a full month` : ` · tháng chưa đủ, đã quy đổi đủ tháng`) : ""}`;
                    return <td key={m.month} className={v == null ? "future" : off ? "season-off" : ""} title={tip}><strong>{v == null ? "—" : `${r2(v)}${part ? "*" : ""}`}</strong></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="seasonality-note">{isEn()
          ? `Orange: actual differs from the configured factor by 0.2 or more.${ref.partialMonth ? ` * ${monShort(ref.partialMonth)} ${ref.currentYear} is a partial month (data to ${ref.lastDate}), scaled to a full month.` : ""} Hover a cell for the actual quantity.`
          : `Ô màu cam: thực tế lệch từ 0,2 trở lên so với hệ số đang cài.${ref.partialMonth ? ` * T${ref.partialMonth}/${ref.currentYear} chưa đủ tháng (dữ liệu đến ${ref.lastDate}), đã quy đổi đủ tháng.` : ""} Rê chuột vào ô để xem số lượng thực tế.`}</p>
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
        {/* Louis 2026-12-27: what is saved now (not the draft), so he can see which products use a substitute's history. */}
        <div className="forecast-history-active">
          <h4>{isEn() ? `Saved substitutions (${settings.historyMappings.length})` : `Đang cài đặt (${settings.historyMappings.length} sản phẩm)`}</h4>
          <p>{isEn() ? "Only the products listed here use a substitute's history; every other product uses its own sales history. No ratio or start date: the whole history of the substitute is used, matched by size." : "Chỉ sản phẩm trong danh sách này dùng lịch sử thay thế; mọi sản phẩm khác dùng lịch sử bán của chính nó. Không có tỷ lệ hay ngày bắt đầu: dùng toàn bộ lịch sử của sản phẩm thay thế, ghép theo size."}</p>
          {settings.historyMappings.length ? (
            <table>
              <thead><tr><th>#</th><th>{isEn() ? "New product (gets the forecast)" : "Sản phẩm mới (nhận forecast)"}</th><th>{isEn() ? "Uses history of" : "Dùng lịch sử của"}</th><th>{isEn() ? "Status" : "Trạng thái"}</th></tr></thead>
              <tbody>{settings.historyMappings.map((m, i) => {
                const t = products.find((p) => p.name === m.targetProduct), src = products.find((p) => p.name === m.sourceProduct);
                const st = !t ? (isEn() ? "New product not in Part Master" : "Sản phẩm mới không còn trong Part Master") : !t.target ? (isEn() ? "Forecast off for the new product" : "Sản phẩm mới đang tắt Forecast") : !src ? (isEn() ? "Substitute not in Part Master" : "Sản phẩm thay thế không có trong Part Master") : (isEn() ? "In use" : "Đang áp dụng");
                return <tr key={i}><td>{i + 1}</td><td><b>{m.targetProduct}</b>{t ? <small>{t.collection}</small> : null}</td><td><b>{m.sourceProduct}</b>{src ? <small>{src.collection}</small> : null}</td><td className={t?.target && src ? "ok" : "warn"}>{st}</td></tr>;
              })}</tbody>
            </table>
          ) : <p className="empty">{isEn() ? "No product uses a substitute's history. All products use their own sales history." : "Chưa có sản phẩm nào dùng lịch sử thay thế. Mọi sản phẩm đang dùng lịch sử bán của chính nó."}</p>}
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
          <article><b>01</b><strong>{V("Lấy số bán tháng làm nền", "Take the base month's sales")}</strong><p>{V("Tháng làm nền là tháng đủ gần nhất. Lấy tổng số bán của cả Product Model trong tháng đó, không chia hệ số. Tháng đó bằng 0 thì forecast bằng 0.", "The base month is the latest complete month. Take the whole Product Model's sales in that month, not divided by any factor. If it is 0, the forecast is 0.")}</p></article>
          <article><b>02</b><strong>{V("Tính tỷ trọng Part/size", "Work out the Part/size mix")}</strong><p>{V("Số bán của Part trong 3 tháng gần nhất ÷ số bán của cả Product Model trong 3 tháng đó.", "Part sales over the last 3 months ÷ the whole Product Model's sales over those 3 months.")}</p></article>
          <article><b>03</b><strong>{V("Nhân dồn hệ số tháng", "Chain the monthly factors")}</strong><p>{V("Hệ số là mức tăng/giảm so với tháng trước. Tháng đầu = số nền × tỷ trọng × hệ số tháng đó; mỗi tháng sau = forecast tháng trước × hệ số của tháng đó.", "A factor is the growth vs the previous month. First month = base × mix × its factor; each later month = previous month × its factor.")}</p></article>
          <article><b>04</b><strong>{V("Ra Forecast Part", "Part forecast")}</strong><p>{V("Mỗi tháng làm tròn lên số nguyên (chuỗi nhân dồn vẫn giữ số lẻ). Doanh thu dự kiến = Qty × giá bán bình quân gần nhất. Tháng đang chạy cũng có forecast.", "Each month is rounded up to a whole unit (the chain keeps decimals). Expected revenue = Qty × latest average selling price. The running month has a forecast too.")}</p></article>
        </div>
        <div className="forecast-equation">
          <span>{V("CÔNG THỨC", "FORMULA")}</span>
          <strong>{V("Forecast tháng đầu = Actual Product Model tháng làm nền × Tỷ trọng Part 3 tháng × Hệ số tháng đầu · Tháng sau = Forecast tháng trước × Hệ số tháng", "First month = Product Model actual of the base month × Part mix (3 months) × first month factor · Later month = previous month × its factor")}</strong>
          <small>{V("Giống file Excel gốc (dòng \"Growth compared to previous month\"); mỗi tháng làm tròn lên", "Same as the original Excel file (row \"Growth compared to previous month\"); each month rounded up")}</small>
        </div>
        <div className="forecast-example">
          <div><span>{V("VÍ DỤ MINH HỌA", "EXAMPLE")}</span><strong>{V("Tháng làm nền T11", "Base month Nov")}</strong></div>
          <div className="forecast-example-numbers">
            <span><small>{V("Product Model bán T11", "Product Model sold in Nov")}</small><b>86</b></span><i>×</i>
            <span><small>{V("Tỷ trọng Part 3 tháng", "Part mix, 3 months")}</small><b>0.40</b></span><i>×</i>
            <span><small>{V("Hệ số T12", "Dec factor")}</small><b>0.80</b></span><i>=</i>
            <span className="result"><small>{V("27,52 → Forecast T12", "27.52 → Dec forecast")}</small><b>28</b></span>
          </div>
          <div className="forecast-example-numbers">
            <span><small>{V("Chuỗi T12 (chưa làm tròn)", "Dec chain (unrounded)")}</small><b>27.52</b></span><i>×</i>
            <span><small>{V("Hệ số T1", "Jan factor")}</small><b>1.00</b></span><i>×</i>
            <span><small>{V("Hệ số T2", "Feb factor")}</small><b>1.10</b></span><i>=</i>
            <span className="result"><small>{V("30,27 → Forecast T2", "30.27 → Feb forecast")}</small><b>31</b></span>
          </div>
        </div>
        <footer>{V("Hệ số bằng 0 thì tháng đó và các tháng sau bằng 0; hệ số trống được tính là 1. Sản phẩm có mapping: số nền lấy theo Product Model nguồn tháng làm nền, tỷ trọng chia theo size của model nguồn trong 3 tháng gần nhất.", "A factor of 0 makes that month and every later month 0; a blank factor counts as 1. Mapped products: the base is the source Product Model's base-month sales, and the mix is split by size from the source model's last 3 months.")}</footer>
      </section>
    </div>
  );
}
