// Cài đặt Forecast: 1:1 port of legacy E2e/C2e (seasonality table with actual references z0e, history mappings, plain-language formula).
// Stored in dashboard_shared_config.forecast_settings; the forecast-run Edge Function reads monthlyFactors from there.
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Calculator, CircleCheck, CloudUpload, Plus, RefreshCw, Save, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { api, readSession, rest } from "../lib/supabase";
import { rowDate, type SalesRow } from "../lib/sales";
import { loadPartMaster, modelFromPart, type PartRow } from "../lib/partMaster";
import { isEn, loc, monShort } from "../lib/i18n";
import { buildForecast } from "../lib/forecastPlan";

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
  const cm = Number(cutoff.slice(5, 7)), dim = new Date(cur, cm, 0).getDate(), partial = lastDay > 0 && lastDay < dim; // U51: same rule as the engine, the last month is complete only with a sale on its last day
  // Louis 2026-12-27 standard method: each year's month qty ÷ the average complete month of that year (the running month is left out).
  const full = (y: number) => Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => (y < cur || m < cm || (m === cm && !partial)));
  const avg = (y: number) => { const ms = full(y); return ms.length ? ms.reduce((a, m) => a + q(y, m), 0) / ms.length : 0; };
  const ap = avg(prev), ac = avg(cur);
  const months: MonthRef[] = Array.from({ length: 12 }, (_, i) => {
    const m = i + 1, isPartial = partial && m === cm;
    return { month: m, priorQty: q(prev, m), currentQty: q(cur, m), priorIndex: ap > 0 ? q(prev, m) / ap : null,
      currentIndex: ac > 0 && full(cur).includes(m) ? q(cur, m) / ac : null, partial: isPartial };
  });
  return { cutoffMonth: cutoff, lastDate: lastDay ? `${String(lastDay).padStart(2, "0")}/${String(cm).padStart(2, "0")}/${cur}` : "", partialMonth: partial ? cm : 0, priorAvg: ap, currentAvg: ac, currentYear: cur, priorYear: prev, months };
}

const V = (vi: string, en: string) => (isEn() ? en : vi);
/** U55: "0,85" or "0.85" -> 0.85; anything else, or outside 0..5, -> null (shown red, Save locked) */
const parseFactor = (t: string): number | null => { const x = t.trim().replace(",", "."); if (!/^(\d+\.?\d*|\.\d+)$/.test(x)) return null; const n = Number(x); return Number.isFinite(n) && n >= 0 && n <= 5 ? n : null; };

export default function ForecastSettings({ canEdit, salesRows }: { canEdit: boolean; products?: string[]; salesRows: SalesRow[] }) {
  const [settings, setSettings] = useState<Settings>({ monthlyFactors: [...DEFAULT], historyMappings: [] });
  const [draft, setDraft] = useState<Settings>(settings);
  const [parts, setParts] = useState<PartRow[]>([]);
  const [loadError, setLoadError] = useState("");
  // U248: nothing can be edited or saved until the saved settings have loaded, so the built-in defaults never overwrite them
  const [loaded, setLoaded] = useState(false), [loadTry, setLoadTry] = useState(0);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  useEffect(() => {
    let on = true;
    setLoaded(false); setLoadError("");
    rest<{ forecast_settings: any; updated_at: string }[]>("dashboard_shared_config?select=forecast_settings,updated_at&id=eq.product-classification&limit=1")
      .then((r) => { if (!on) return; const s = normalise(r[0]?.forecast_settings); setSettings({ ...s, updatedAt: r[0]?.updated_at || s.updatedAt }); setLoaded(true); })
      .catch(() => on && setLoadError(V("Chưa tải được hệ số mùa vụ đã lưu, nên chưa thể sửa hay lưu (để tránh ghi đè số đang dùng). Hãy bấm Thử lại.", "The saved seasonal factors could not be loaded, so editing and saving are locked (to avoid overwriting them). Press Try again.")));
    return () => { on = false; };
  }, [loadTry]);
  useEffect(() => { loadPartMaster().then((r) => setParts(r.rows)).catch(() => setParts([])); }, []);
  useEffect(() => setDraft({ ...settings, monthlyFactors: [...settings.monthlyFactors], historyMappings: settings.historyMappings.map((m) => ({ ...m })) }), [settings]);
  // U55: the factor cells keep the text being typed (type=text, "," or "." accepted); checked on blur and on save, never silently changed
  const [ftext, setFtext] = useState<string[]>(() => DEFAULT.map(String));
  useEffect(() => setFtext(settings.monthlyFactors.map(String)), [settings]);

  const ref = useMemo(() => seasonality(salesRows, parts), [salesRows, parts]);
  // the index the forecast uses: computed by the engine from sales (same call as the Forecast screen), overrides applied
  const idx = useMemo(() => { if (!parts.length) return null; const pl = buildForecast(salesRows, parts, { monthlyFactors: draft.monthlyFactors, historyMappings: [] }); return { ...pl.seasonalIndex, product: pl.factorProduct, cutoff: pl.cutoffMonth, chain: pl.chainLevels }; }, [salesRows, parts, draft.monthlyFactors]);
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
    setFtext((t) => t.map((x, k) => (k === i ? v : x)));
    const n = parseFactor(v);
    if (n != null) setDraft((d) => ({ ...d, monthlyFactors: d.monthlyFactors.map((x, k) => (k === i ? n : x)) }));
    setMsg("");
  };
  const blurFactor = (i: number) => {
    const t = ftext[i].trim();
    if (t === "" || parseFactor(t) === 0) { setFtext((a) => a.map((x, k) => (k === i ? "1" : x))); setDraft((d) => ({ ...d, monthlyFactors: d.monthlyFactors.map((x, k) => (k === i ? 1 : x)) })); }
    else if (parseFactor(t) != null) setFtext((a) => a.map((x, k) => (k === i ? String(parseFactor(t)) : x)));
  };
  const badFactors = ftext.map((t, i) => (t.trim() !== "" && parseFactor(t) == null ? i : -1)).filter((i) => i >= 0);
  const setMap = (i: number, patch: Partial<Mapping>) => { setDraft((d) => ({ ...d, historyMappings: d.historyMappings.map((m, k) => (k === i ? { ...m, ...patch } : m)) })); setMsg(""); };
  const save = async () => {
    if (badFactors.length) return setMsg(V(`Hệ số ${badFactors.map((i) => `T${i + 1}`).join(", ")} không hợp lệ: nhập số từ 0 đến 5 (dùng dấu . hoặc ,).`, `Invalid factor for ${badFactors.map((i) => monShort(i + 1)).join(", ")}: enter a number from 0 to 5 (. or , as decimal).`));
    if (draft.historyMappings.some((m) => !m.targetProduct || !m.sourceProduct)) return setMsg("Hãy chọn đủ sản phẩm mới và sản phẩm lịch sử trước khi lưu.");
    if (draft.historyMappings.some((m) => !targetNames.has(m.targetProduct) || !allNames.has(m.sourceProduct))) return setMsg("Hãy chọn sản phẩm trong danh sách gợi ý sau khi tìm kiếm.");
    setBusy(true); setMsg("");
    try {
      const n = normalise(draft), at = new Date().toISOString();
      await api("/rest/v1/dashboard_shared_config?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: { id: "product-classification", forecast_settings: { monthlyFactors: n.monthlyFactors.map((x) => (x > 0 ? x : 1)), historyMappings: n.historyMappings, updatedAt: at }, updated_by: readSession()?.user.id, updated_at: at },
      });
      setSettings({ ...n, updatedAt: at });
      setMsg("Đã lưu hệ số mùa vụ và nguồn lịch sử sản phẩm lên Supabase.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Không thể lưu cấu hình Forecast.");
    } finally { setBusy(false); }
  };
  const r2 = (v: number | null) => (v == null ? "—" : f2.format(v));
  const lock = !canEdit || busy || !loaded;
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
            <button type="button" onClick={() => { setDraft((d) => ({ ...d, monthlyFactors: [...DEFAULT] })); setFtext(DEFAULT.map(String)); setMsg(""); }} disabled={lock}><RefreshCw /> {V("Mặc định", "Default")}</button>
            <button className="primary" type="button" onClick={() => void save()} disabled={lock || badFactors.length > 0}><Save /> {busy ? "Đang lưu…" : "Lưu cấu hình"}</button>
          </div>
        </header>
        <div className="seasonality-scroll">
          <table>
            <thead><tr><th>Chỉ tiêu</th>{DEFAULT.map((_, i) => <th key={i}>{isEn() ? monShort(i + 1) : `T${i + 1}`}</th>)}</tr></thead>
            <tbody>
              <tr className="seasonality-input-row">
                <th><SlidersHorizontal /><span>{V("Hệ số so với tháng trước (Sales cung cấp)", "Growth vs previous month (from Sales)")}</span><small>{idx ? V(`Tích 12 hệ số: ${f2.format(idx.product)}`, `Product of the 12 factors: ${f2.format(idx.product)}`) : ""}</small></th>
                {ftext.map((v, i) => { const bad = badFactors.includes(i); return <td key={i}><input aria-label={`${monShort(i + 1)} factor`} type="text" inputMode="decimal" value={v} aria-invalid={bad} style={bad ? { borderColor: "#c0392b", color: "#c0392b", background: "#fdecea" } : undefined} title={bad ? V("Nhập số từ 0 đến 5", "Enter a number from 0 to 5") : V("Hệ số so với tháng trước, từ 0 đến 5; để trống hoặc 0 sẽ tính là 1", "Factor vs previous month, 0 to 5; blank or 0 counts as 1")} disabled={lock} onChange={(e) => setFactor(i, e.target.value)} onBlur={() => blurFactor(i)} /></td>; })}
              </tr>
              <tr>
                <th><span>{V("Hệ số nhân dồn đang dùng", "Chained factor used")}</span><small>{idx ? V(`Áp đúng hệ số anh cài, nhân dồn từ tháng nền T${Number(idx.cutoff.slice(5, 7))}/${idx.cutoff.slice(0, 4)} (= 1), không chia phần lệch`, `Your factors as typed, chained from the base month ${idx.cutoff} (= 1), no gap closing`) : ""}</small></th>
                {Array.from({ length: 12 }, (_, i) => { const m = idx ? Object.keys(idx.chain).find((k) => k > idx.cutoff && Number(k.slice(5, 7)) === i + 1) : undefined; return <td key={i} title={m ? m : undefined}><strong>{r2(m ? idx!.chain[m] : null)}</strong></td>; })}
              </tr>
              <tr>
                <th><span>{V("Chỉ số tự tính từ số bán (tham khảo)", "Index computed from sales (reference)")}</span><small>{idx ? V(`Không dùng để tính · năm: ${idx.years.map((y) => `${y.year} (${y.months} tháng)`).join(", ")}`, `Not used · years: ${idx.years.map((y) => `${y.year} (${y.months} months)`).join(", ")}`) : "…"}</small></th>
                {Array.from({ length: 12 }, (_, i) => <td key={i} className="future"><strong>{r2(idx?.auto[i] ?? null)}</strong></td>)}
              </tr>
              {([["prior", ref.priorYear, ref.priorAvg], ["current", ref.currentYear, ref.currentAvg]] as const).map(([w, y, av]) => (
                <tr key={w}>
                  <th><span>{isEn() ? `${y} actual seasonality` : `Mùa vụ thực tế ${y}`}</span><small>{w === "current" && ref.lastDate ? (isEn() ? `Qty ÷ average month · data to ${ref.lastDate}` : `Qty ÷ TB tháng · dữ liệu đến ${ref.lastDate}`) : (isEn() ? "Qty ÷ average month of the year" : "Qty tháng ÷ TB tháng của năm")}</small></th>
                  {ref.months.map((m, i) => {
                    const v = w === "prior" ? m.priorIndex : m.currentIndex, q = w === "prior" ? m.priorQty : m.currentQty, part = w === "current" && m.partial;
                    const off = v != null && idx?.auto[i] != null && Math.round(Math.abs(v - Number(idx.auto[i])) * 100) >= 20; /* U224: same scale (month ÷ average month) */
                    const tip = v == null ? (part ? V("Tháng đang chạy, chưa tính", "Month still running, not used") : "") : `Qty ${f1.format(q)} · ${isEn() ? "average month" : "TB tháng"} ${f1.format(Math.round(av))}`;
                    return <td key={m.month} className={v == null ? "future" : off ? "season-off" : ""} title={tip}><strong>{v == null ? (part ? "*" : "—") : r2(v)}</strong></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="seasonality-note">{isEn()
          ? `Orange: that year differs from the index computed from sales by 0.2 or more.${ref.partialMonth ? ` * ${monShort(ref.partialMonth)} ${ref.currentYear} is still running (data to ${ref.lastDate}) and is not used.` : ""} Hover a cell for the actual quantity.`
          : `Ô màu cam: năm đó lệch từ 0,2 trở lên so với chỉ số tự tính từ số bán.${ref.partialMonth ? ` * T${ref.partialMonth}/${ref.currentYear} chưa hết tháng (dữ liệu đến ${ref.lastDate}) nên chưa tính.` : ""} Rê chuột vào ô để xem số lượng thực tế.`}</p>
        {(msg || err) && <div className={`seasonality-message${err ? " error" : ""}`} role={err ? "alert" : undefined}>{err ? <RefreshCw /> : <CircleCheck />}{err || msg}{err ? <button type="button" className="fs-retry" onClick={() => setLoadTry((n) => n + 1)}>{V("Thử lại", "Try again")}</button> : null}</div>}
        {!loaded && !err ? <p className="seasonality-readonly">{V("Đang tải hệ số đã lưu…", "Loading the saved factors…")}</p> : null}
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
                    <input type="search" list={`forecast-target-products-${i}`} value={m.targetProduct} placeholder="Gõ để tìm sản phẩm mới…" disabled={lock} onChange={(e) => setMap(i, { targetProduct: e.target.value })} />
                    <datalist id={`forecast-target-products-${i}`}>{targets.filter((p) => p.name === m.targetProduct || !usedTargets.has(p.name)).map((p) => <option key={p.name} value={p.name} label={p.collection} />)}</datalist>
                  </div>
                </label>
                <ArrowRight className="forecast-history-arrow" />
                <label>
                  <span>SẢN PHẨM CUNG CẤP LỊCH SỬ SALE</span>
                  <div className="forecast-history-combobox">
                    <Search aria-hidden="true" />
                    <input type="search" list={`forecast-source-products-${i}`} value={m.sourceProduct} placeholder="Gõ để tìm sản phẩm lịch sử…" disabled={lock} onChange={(e) => setMap(i, { sourceProduct: e.target.value })} />
                    <datalist id={`forecast-source-products-${i}`}>{products.filter((p) => p.name !== m.targetProduct).map((p) => <option key={p.name} value={p.name} label={p.collection} />)}</datalist>
                  </div>
                </label>
                <button type="button" className="forecast-history-delete" aria-label="Xoá ánh xạ" title="Xoá ánh xạ" disabled={lock} onClick={() => { setDraft((d) => ({ ...d, historyMappings: d.historyMappings.filter((_, k) => k !== i) })); setMsg(""); }}><Trash2 /></button>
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
          <article><b>01</b><strong>{V("Hệ số mùa vụ", "Seasonal factors")}</strong><p>{V("Dùng đúng hệ số so với tháng trước anh cài: tháng nền = 1, mỗi tháng sau = tháng trước × hệ số của tháng đó (nhân dồn, không chia phần lệch 12 tháng).", "Your growth-vs-previous-month factors as typed: base month = 1, each later month = previous × that month's factor (chained, no 12-month gap closing).")}</p></article>
          <article><b>02</b><strong>{V("Mức nền Product Model", "Product Model level")}</strong><p>{V("Bình quân 3 tháng đủ gần nhất, mỗi tháng quy về tháng nền (÷ hệ số nhân dồn của nó) (chỉ tính từ tháng bắt đầu bán). Model bán lác đác dùng Croston/SBA. 3 tháng không bán thì mức nền = 0.", "Average of the last 3 complete months, each brought to the base month (÷ its chained factor) (counting from the first sale). Sporadic models use Croston/SBA. Nothing sold in 3 months gives level 0.")}</p></article>
          <article><b>03</b><strong>{V("Tỷ trọng Part/size", "Part/size mix")}</strong><p>{V("Số bán của Part trong 12 tháng gần nhất ÷ số bán của cả Product Model trong 12 tháng đó.", "Part sales over the last 12 months ÷ the whole Product Model's sales over those 12 months.")}</p></article>
          <article><b>04</b><strong>{V("Ra Forecast Part", "Part forecast")}</strong><p>{V("Mỗi tháng: mức nền × hệ số nhân dồn đến tháng đó × tỷ trọng, làm tròn lên số nguyên. Doanh thu dự kiến = Qty × giá bán bình quân gần nhất.", "Each month: level × the chained factor up to that month × mix, rounded up to a whole unit. Expected revenue = Qty × latest average selling price.")}</p></article>
        </div>
        <div className="forecast-equation">
          <span>{V("CÔNG THỨC", "FORMULA")}</span>
          <strong>{V("Forecast Part tháng X = Mức nền Product Model × (tích hệ số từ sau tháng nền đến tháng X) × Tỷ trọng Part 12 tháng", "Part forecast for month X = Product Model level × (product of the factors from after the base month to X) × Part mix (12 months)")}</strong>
          <small>{V("Mỗi tháng làm tròn lên số nguyên", "Each month rounded up to a whole unit")}</small>
        </div>
        <div className="forecast-example">
          <div><span>{V("VÍ DỤ MINH HỌA", "EXAMPLE")}</span><strong>{V("Một size Queen", "A Queen size")}</strong></div>
          <div className="forecast-example-numbers">
            <span><small>{V("Mức nền model", "Model level")}</small><b>87.37</b></span><i>×</i>
            <span><small>{V("Hệ số nhân dồn đến T3", "Chained factor to Mar")}</small><b>1.19</b></span><i>×</i>
            <span><small>{V("Tỷ trọng Queen 12 tháng", "Queen mix, 12 months")}</small><b>0.45</b></span><i>=</i>
            <span className="result"><small>{V("46,8 → làm tròn lên", "46.8 → rounded up")}</small><b>47</b></span>
          </div>
        </div>
        <footer>{V("Sản phẩm có mapping: mức nền lấy theo Product Model nguồn, tỷ trọng chia theo size của model nguồn trong 12 tháng gần nhất.", "Mapped products: the level comes from the source Product Model, and the mix is split by size from the source model's last 12 months.")}</footer>
      </section>
    </div>
  );
}
