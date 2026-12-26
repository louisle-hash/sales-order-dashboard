// Cài đặt Forecast: monthly seasonality factors + history mappings (legacy E2e, stored in dashboard_shared_config.forecast_settings).
import type { SalesRow } from "../lib/sales";
// The forecast-run Edge Function reads monthlyFactors from here.
import { useEffect, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { Panel } from "../components/ui";
import { dmy } from "../lib/format";
import { api, readSession, rest } from "../lib/supabase";

const DEFAULT = [1, 1, 1.6, 0.81, 0.99, 1, 1.08, 1.06, 0.91, 0.85, 1.2, 1];
interface Mapping { targetProduct: string; sourceProduct: string }
const tidy = (s: unknown) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

export default function ForecastSettings({ canEdit, products }: { canEdit: boolean; products: string[]; salesRows: SalesRow[] }) {
  const [factors, setFactors] = useState<number[] | null>(null);
  const [maps, setMaps] = useState<Mapping[]>([]);
  const [updated, setUpdated] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(""), [err, setErr] = useState("");
  useEffect(() => {
    rest<{ forecast_settings: any; updated_at: string }[]>("dashboard_shared_config?select=forecast_settings,updated_at&id=eq.product-classification&limit=1")
      .then((r) => {
        const s = r[0]?.forecast_settings || {};
        const raw: unknown[] = Array.isArray(s.monthlyFactors) ? s.monthlyFactors : Array.isArray(s.monthly_factors) ? s.monthly_factors : [];
        setFactors(DEFAULT.map((d, i) => { const v = Number(raw[i]); return Number.isFinite(v) && v >= 0 && v <= 5 ? v : d; }));
        const hm: any[] = Array.isArray(s.historyMappings) ? s.historyMappings : Array.isArray(s.history_mappings) ? s.history_mappings : [];
        setMaps(hm.map((m) => ({ targetProduct: tidy(m?.targetProduct ?? m?.target_product), sourceProduct: tidy(m?.sourceProduct ?? m?.source_product) })).filter((m) => m.targetProduct && m.sourceProduct));
        setUpdated(s.updatedAt || r[0]?.updated_at || null);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  const save = async () => {
    if (!factors) return;
    const bad = factors.findIndex((v) => !(v >= 0 && v <= 5));
    if (bad >= 0) return setMsg(`Hệ số tháng ${bad + 1} phải từ 0 đến 5.`);
    const seen = new Map<string, Mapping>();
    for (const m of maps) { const t = tidy(m.targetProduct), s = tidy(m.sourceProduct); if (t && s && t.toUpperCase() !== s.toUpperCase()) seen.set(t.toUpperCase(), { targetProduct: t, sourceProduct: s }); }
    setBusy(true); setMsg("");
    const at = new Date().toISOString();
    try {
      await api("/rest/v1/dashboard_shared_config?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: { id: "product-classification", forecast_settings: { monthlyFactors: factors, historyMappings: [...seen.values()], updatedAt: at }, updated_by: readSession()?.user.id, updated_at: at },
      });
      setMaps([...seen.values()]); setUpdated(at); setMsg("Đã lưu cài đặt Forecast. Lần tạo forecast sau sẽ dùng hệ số mới.");
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  if (err) return <div className="inline-error">Không đọc được cài đặt Forecast: {err}</div>;
  if (!factors) return <section className="panel"><h2>Đang tải cài đặt Forecast…</h2></section>;
  const avg = factors.reduce((a, b) => a + b, 0) / 12;
  return (
    <>
      <div className="section-lead">
        <div>
          <span>QUẢN TRỊ NHU CẦU</span>
          <h2>Cài đặt Forecast</h2>
          <p>Forecast tháng = mức bán nền của model × tỷ trọng Part YTD × hệ số tháng, làm tròn lên. Hệ số tháng và ánh xạ lịch sử ở đây dùng chung cho cả công ty.</p>
        </div>
        <div className="lead-stat"><span>Cập nhật</span><strong style={{ fontSize: 20 }}>{dmy(updated)}</strong></div>
      </div>
      {msg && <div className="inline-error" style={{ background: "#eef6f1", borderColor: "#c1dfca", color: "#1f5a35" }}>{msg}</div>}
      <div className="grid-2">
        <Panel title="Hệ số tháng (mùa vụ)" sub={`1 = tháng bình thường. Trung bình hiện tại ${avg.toFixed(2)}. Mặc định: ${DEFAULT.join(" · ")}`}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(110px,1fr))", gap: 10 }}>
            {factors.map((v, i) => (
              <label key={i}>Tháng {i + 1}
                <input type="number" step="0.01" min={0} max={5} value={v} disabled={!canEdit} onChange={(e) => setFactors(factors.map((x, k) => (k === i ? Number(e.target.value) : x)))} />
              </label>
            ))}
          </div>
          {canEdit && <div style={{ marginTop: 10 }}><button className="secondary" onClick={() => setFactors([...DEFAULT])}>Về mặc định</button></div>}
        </Panel>
        <Panel title="Ánh xạ lịch sử sản phẩm" sub="Sản phẩm mới chưa có lịch sử bán: lấy lịch sử của một sản phẩm cũ tương đương">
          <datalist id="fc-products">{products.map((p) => <option key={p} value={p} />)}</datalist>
          <div style={{ display: "grid", gap: 8 }}>
            {maps.map((m, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: 8, alignItems: "end" }}>
                <label>Sản phẩm mới<input list="fc-products" value={m.targetProduct} disabled={!canEdit} onChange={(e) => setMaps(maps.map((x, k) => (k === i ? { ...x, targetProduct: e.target.value } : x)))} /></label>
                <label>Dùng lịch sử của<input list="fc-products" value={m.sourceProduct} disabled={!canEdit} onChange={(e) => setMaps(maps.map((x, k) => (k === i ? { ...x, sourceProduct: e.target.value } : x)))} /></label>
                {canEdit && <button className="secondary" aria-label="Xoá ánh xạ" onClick={() => setMaps(maps.filter((_, k) => k !== i))}><Trash2 size={14} /></button>}
              </div>
            ))}
            {!maps.length && <p className="note">Chưa có ánh xạ nào.</p>}
            {canEdit && <div><button className="secondary" onClick={() => setMaps([...maps, { targetProduct: "", sourceProduct: "" }])}><Plus size={14} />Thêm ánh xạ</button></div>}
          </div>
        </Panel>
      </div>
      {canEdit && <div style={{ marginTop: 12 }}><button className="primary" disabled={busy} onClick={() => void save()}><Save />{busy ? "Đang lưu…" : "Lưu cài đặt Forecast"}</button></div>}
    </>
  );
}
