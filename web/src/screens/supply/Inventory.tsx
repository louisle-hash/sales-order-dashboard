// Tồn kho: 1:1 port of legacy x2e (MRP inventory snapshot from the latest Supabase inventory import).
// The old app also fell back to an Inventory.xlsx embedded in its HTML; the new app keeps data out of the repo, so it reads Supabase only.
import { useEffect, useMemo, useState } from "react";
import { LoadError } from "../../components/ui";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronLeft, ChevronRight, CircleCheck, Database, FileSpreadsheet, Search, TriangleAlert, Warehouse } from "lucide-react";
import type { PartRow } from "../../lib/partMaster";
import { api, restAll } from "../../lib/supabase";
import { INVENTORY_LOCATIONS } from "../../lib/sourceImports";
import { cmpBySize, partResolver } from "../../lib/supplyCommon";
import { isEn } from "../../lib/i18n";
import { cachedLoad, peekCached } from "../../lib/dataCache";

interface InvLoc { location: string; quantity: number; value: number }
export interface InvItem { partNumber: string; normalizedPartNumber: string; description: string; uom: string; quantity: number; value: number; locations: InvLoc[] }
export interface InvSnap { counted?: string[]; fileName: string; year: number; month: number; snapshotDate?: string; includedRowCount: number; excludedRowCount: number; totalValue: number; locations: { location: string; value: number; partCount: number }[]; items: InvItem[] }

const invRowsCache = new Map<string, InvItem[]>();
/* Louis 2026-12-28: kept across screens / app restarts; reloaded only when the latest stock import changes */
export const peekInventory = () => peekCached<InvSnap | null>("inventory");
export function loadInventory(force = false): Promise<InvSnap | null> { return cachedLoad("inventory", ["inventory_import_id", "item_master_n", "planning_settings"], loadInventoryRaw, { force }); }
async function loadInventoryRaw(): Promise<InvSnap | null> {
  /* Louis 2026-12-29: only the locations in planning_settings.inventory_locations count (same list as MRP), case-insensitive */
  const counted: string[] = await api<any[]>("/rest/v1/planning_settings?select=inventory_locations&limit=1").then((x) => (Array.isArray(x.data?.[0]?.inventory_locations) && x.data![0].inventory_locations.length ? x.data![0].inventory_locations : INVENTORY_LOCATIONS)).catch(() => INVENTORY_LOCATIONS);
  const isIn = (l: string) => counted.some((c) => c.toLowerCase() === String(l || "").toLowerCase());
  /* U110: the same stock as MRP — v_latest_inventory_import (latest snapshot_date), then the older ones as fallback */
  const SEL = "id,file_name,snapshot_year,snapshot_month,snapshot_date,included_row_count,excluded_row_count,item_count,total_value,summary,imported_at";
  const top = await api<any[]>("/rest/v1/v_latest_inventory_import?select=id").then((x) => x.data?.[0]?.id as string | undefined).catch(() => undefined);
  const r = await api<any[]>(`/rest/v1/inventory_imports?select=${SEL}&import_status=eq.complete&order=snapshot_date.desc.nullslast,imported_at.desc&limit=25`, { headers: { Prefer: "count=exact", Range: "0-24" } });
  const list = (r.data || []).slice().sort((a, b) => (a.id === top ? -1 : b.id === top ? 1 : 0));
  for (const a of list) {
    const n = Number(a.item_count) || 0;
    if (!a.id || n <= 0) continue;
    const hit = invRowsCache.get(a.id);
    const rows = hit ? hit.map((payload) => ({ payload })) : await restAll<{ payload: InvItem }>(`inventory_import_rows?select=source_row,payload&import_id=eq.${encodeURIComponent(a.id)}&order=source_row.asc`, n);
    const raw = rows.map((x) => x.payload).filter((x) => x?.partNumber);
    if (raw.length !== n) continue;
    invRowsCache.set(a.id, raw); /* rows of one import never change (Speed) */
    const allLocs = raw.reduce((a2, it) => a2 + (it.locations || []).length, 0); /* U200: counts follow today's location list */
    const items = raw.map((it) => { const ls = (it.locations || []).filter((l) => isIn(l.location)); return { ...it, locations: ls, quantity: ls.reduce((s2, l) => s2 + (Number(l.quantity) || 0), 0), value: ls.reduce((s2, l) => s2 + (Number(l.value) || 0), 0) }; }).filter((it) => it.locations.length);
    return { fileName: a.file_name, year: Number(a.snapshot_year), month: Number(a.snapshot_month), snapshotDate: a.snapshot_date ? String(a.snapshot_date).slice(0, 10) : undefined, includedRowCount: items.reduce((a2, i) => a2 + i.locations.length, 0), excludedRowCount: allLocs - items.reduce((a2, i) => a2 + i.locations.length, 0), totalValue: items.reduce((s2, i) => s2 + i.value, 0), locations: counted.map((c) => { const ls = items.flatMap((i) => i.locations.filter((l) => l.location.toLowerCase() === c.toLowerCase())); return { location: c, value: ls.reduce((s2, l) => s2 + (Number(l.value) || 0), 0), partCount: ls.length }; }), items, counted };
  }
  return null;
}

const I2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd4 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const short = (e: number) => (Math.abs(e) >= 1e6 ? `$${(e / 1e6).toFixed(2)}M` : Math.abs(e) >= 1e3 ? `$${(e / 1e3).toFixed(0)}K` : usd0.format(e));
const PAGE = 100;

export default function Inventory({ parts }: { parts: PartRow[] }) {
  const [snap, setSnap] = useState<InvSnap | null>(peekInventory() ?? null), [loading, setLoading] = useState(peekInventory() === undefined), [err, setErr] = useState("");
  const [q, setQ] = useState(""), [group, setGroup] = useState("all"), [loc, setLoc] = useState("all"), [uom, setUom] = useState("all"), [page, setPage] = useState(1);
  const [tryN, setTryN] = useState(0);
  useEffect(() => {
    let alive = true; setErr("");
    loadInventory().then((s) => { if (alive) setSnap(s); }).catch((e) => alive && setErr(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [tryN]);
  const res = useMemo(() => partResolver(parts), [parts]);
  const items = useMemo(() => (snap?.items || []).map((it) => { const m = res.resolve(it.partNumber, it.description); return { ...it, master: m, partGroup: m?.partGroup || (isEn() ? "No Master" : "Chưa có Master") }; }), [snap, res]);
  const groups = useMemo(() => [...new Set(items.map((i) => i.partGroup))].sort(), [items]);
  const uoms = useMemo(() => [...new Set(items.map((i) => i.uom))].sort(), [items]);
  const list = useMemo(() => {
    const t = q.trim().toLocaleLowerCase();
    return items.flatMap((it) => {
      const ls = loc === "all" ? it.locations : it.locations.filter((l) => l.location === loc);
      if (!ls.length) return [];
      const qty = ls.reduce((s, l) => s + l.quantity, 0), val = ls.reduce((s, l) => s + l.value, 0);
      return [{ ...it, locations: ls, quantity: qty, value: val, unitCost: qty ? val / qty : 0 }];
    }).filter((it) => (group === "all" || it.partGroup === group) && (uom === "all" || it.uom === uom) && (!t || `${it.partNumber} ${it.description} ${it.partGroup}`.toLocaleLowerCase().includes(t)))
      .sort((a, b) => a.partGroup.localeCompare(b.partGroup, undefined, { numeric: true }) || cmpBySize({ code: a.partNumber, name: a.description }, { code: b.partNumber, name: b.description }));
  }, [items, loc, group, q, uom]);
  useEffect(() => setPage(1), [loc, group, q, uom]);
  const pages = Math.max(1, Math.ceil(list.length / PAGE)), shown = list.slice((page - 1) * PAGE, page * PAGE);
  const matched = items.filter((i) => i.master).length;
  const chart = (snap?.locations || []).map((l) => ({ name: l.location.replace("WC-", "WC ").replace("MNX-", "MNX "), value: l.value, parts: l.partCount }));
  const uomMix = useMemo(() => { const m = new Map<string, { quantity: number; parts: number }>(); items.forEach((i) => { const a = m.get(i.uom) || { quantity: 0, parts: 0 }; a.quantity += i.quantity; a.parts += 1; m.set(i.uom, a); }); return [...m.entries()].sort((a, b) => b[1].parts - a[1].parts); }, [items]);
  return (
    <div className="inventory-page">
      <section className="inventory-hero">
        <div><span>KIỂM SOÁT TỒN KHO</span><h2>Tồn kho phục vụ MRP</h2><p>{isEn() ? `Uses the latest period and adds stock only in the ${(snap?.counted || INVENTORY_LOCATIONS).length} counted locations.` : `Tự động lấy kỳ mới nhất và chỉ cộng tồn trong ${(snap?.counted || INVENTORY_LOCATIONS).length} kho được tính.`}</p></div>
        <div className="inventory-period"><Database /><div><small>KỲ TỒN ĐANG DÙNG</small><strong>{snap ? (snap.snapshotDate ? snap.snapshotDate.split("-").reverse().join("/") : `${String(snap.month).padStart(2, "0")}/${snap.year}`) : "—"}</strong><span>{snap?.fileName || (loading ? "Đang đọc dữ liệu" : "Chưa có snapshot trên Supabase")}</span></div></div>
      </section>
      <section className="inventory-source-bar">
        <FileSpreadsheet />
        <div>
          <strong>{loading ? "Đang xử lý Inventory.xlsx…" : "Dữ liệu tồn đã sẵn sàng"}</strong>
          <span>{snap ? (isEn() ? `${snap.includedRowCount.toLocaleString("en-US")} item·location counted · ${snap.excludedRowCount.toLocaleString("en-US")} outside the counted locations` : `${snap.includedRowCount.toLocaleString("en-US")} mã·kho được tính · ${snap.excludedRowCount.toLocaleString("en-US")} mã·kho ngoài phạm vi`) : "Nhập file tồn kho để bắt đầu."}</span>
        </div>
        <b>Nhập file tại Quản trị dữ liệu</b>
      </section>
      {err ? <LoadError what="Không tải được tồn kho" error={err} onRetry={() => setTryN((n) => n + 1)} /> : null}
      <section className="inventory-rule">
        <CircleCheck />
        <div><strong>Location được tính</strong><span>Tồn đầu kỳ = tổng Qty theo Part Number + UOM tại kỳ mới nhất.</span></div>
        <div className="inventory-location-chips">{(snap?.counted || INVENTORY_LOCATIONS).map((l) => <b key={l}>{l}</b>)}</div>
      </section>
      <div className="inventory-kpis">
        <article className="blue"><span>PART CÓ TỒN</span><strong>{snap?.items.length.toLocaleString("en-US") || "—"}</strong><small>Gom theo Part Number + UOM</small></article>
        <article className="green"><span>GIÁ TRỊ TỒN</span><strong>{snap ? short(snap.totalValue) : "—"}</strong><small>{isEn() ? `Qty × Cost across ${(snap?.counted || INVENTORY_LOCATIONS).length} locations` : `Qty × Cost trong ${(snap?.counted || INVENTORY_LOCATIONS).length} kho`}</small></article>
        <article><span>KHỚP MASTER DATA</span><strong>{snap ? matched.toLocaleString("en-US") : "—"}</strong><small>{snap?.items.length ? `${((matched / snap.items.length) * 100).toFixed(1)}%` : "—"}</small></article>
        <article className="amber"><span>{isEn() ? "OUTSIDE (ITEM·LOCATION)" : "MÃ·KHO BỊ LOẠI"}</span><strong>{snap?.excludedRowCount.toLocaleString("en-US") || "—"}</strong><small>Location ngoài phạm vi MRP</small></article>
      </div>
      <div className="inventory-summary-grid">
        <section className="inventory-card inventory-chart-card">
          <header><div><span>GIÁ TRỊ TỒN THEO LOCATION</span><h3>Phân bổ tồn kho đang được tính</h3></div><b>{snap ? usd0.format(snap.totalValue) : "—"}</b></header>
          <div className="inventory-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ top: 12, right: 10, left: 4, bottom: 12 }}>
                <CartesianGrid stroke="#e3eaf0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} />
                <YAxis tick={{ fontSize: 10 }} tickFormatter={short} width={58} />
                <Tooltip formatter={(v) => [usd0.format(Number(v || 0)), "Giá trị tồn"]} labelFormatter={(l, p) => `${String(l)} · ${(p as any)?.[0]?.payload?.parts || 0} Part`} />
                <Bar dataKey="value" fill="#245d8a" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="inventory-card inventory-uom-card">
          <header><div><span>CƠ CẤU UOM</span><h3>Số lượng theo đúng đơn vị gốc</h3></div></header>
          <div>{uomMix.map(([u, a]) => <article key={u}><b>{u}</b><strong>{I2.format(a.quantity)}</strong><span>{a.parts.toLocaleString("en-US")} Part</span></article>)}</div>
          <p><TriangleAlert />Không cộng chéo các UOM. MRP phải quy đổi UOM trước khi bù trừ tồn.</p>
        </section>
      </div>
      <section className="inventory-table-card">
        <header><div><span>CHI TIẾT TỒN THEO PART NUMBER</span><h3>Tồn đầu kỳ dùng cho MRP</h3></div><b>{list.length.toLocaleString("en-US")} Part</b></header>
        <div className="inventory-filters">
          <label className="inventory-search"><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm Part Number hoặc mô tả…" /></label>
          <select value={group} onChange={(e) => setGroup(e.target.value)}><option value="all">Tất cả CF-Part Group</option>{groups.map((g) => <option key={g}>{g}</option>)}</select>
          <select value={loc} onChange={(e) => setLoc(e.target.value)}><option value="all">Tất cả location</option>{(snap?.counted || INVENTORY_LOCATIONS).map((l) => <option key={l}>{l}</option>)}</select>
          <select value={uom} onChange={(e) => setUom(e.target.value)}><option value="all">Tất cả UOM</option>{uoms.map((u) => <option key={u}>{u}</option>)}</select>
        </div>
        <div className="inventory-table-scroll">
          <table>
            <thead><tr><th>CF-PART GROUP</th><th>PART NUMBER</th><th>UOM</th><th>LOCATION CÓ TỒN</th><th>TỒN ĐẦU KỲ</th><th>GIÁ VỐN / UOM</th><th>GIÁ TRỊ TỒN</th><th>MASTER DATA</th></tr></thead>
            <tbody>
              {shown.map((it) => (
                <tr key={`${it.normalizedPartNumber}\u001f${it.uom}`}>
                  <td><strong>{it.partGroup}</strong></td>
                  <td><strong>{it.partNumber}</strong><small>{it.description}</small></td>
                  <td><b>{it.uom}</b></td>
                  <td><div className="inventory-location-list">{it.locations.map((l) => <span key={l.location}>{l.location} <b>{I2.format(l.quantity)}</b></span>)}</div></td>
                  <td className="number emphasis">{I2.format(it.quantity)}</td>
                  <td className="number">{usd4.format(it.unitCost)}</td>
                  <td className="number emphasis">{usd0.format(it.value)}</td>
                  <td><span className={`inventory-master-badge ${it.master ? "ready" : "missing"}`}>{it.master ? (isEn() ? "Linked" : "Đã nối") : isEn() ? "Missing" : "Chưa có"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <footer>
          <span>{`Hiển thị ${(page - 1) * PAGE + (shown.length ? 1 : 0)}–${(page - 1) * PAGE + shown.length} / ${list.length.toLocaleString("en-US")}`}</span>
          <div>
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}><ChevronLeft /></button>
            <b>{page} / {pages}</b>
            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page === pages}><ChevronRight /></button>
          </div>
        </footer>
      </section>
      <section className="inventory-footnote"><Warehouse /><div><strong>Phạm vi dữ liệu hiện tại</strong><span>File chỉ có Qty tồn vật lý và Cost; chưa có Allocated/Reserved. Vì vậy màn hình chưa suy diễn tồn khả dụng.</span></div></section>
    </div>
  );
}
