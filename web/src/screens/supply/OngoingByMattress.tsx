// Ongoing → "Theo nệm" (Louis 2026-12-27): per mattress, is what is on the way too much or too little?
import { Fragment, useEffect, useMemo, useState } from "react";
import { LoadError } from "../../components/ui";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { isEn } from "../../lib/i18n";
import { loadMattressSupply, peekMattress, type Cover, type Mattress, type MattressData, type Status } from "../../lib/mattressSupply";

const V = (vi: string, en: string) => (isEn() ? en : vi);
const q0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const q1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const q4 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }); /* U124 */
const srcText = (r: Mattress) => (r.bundle ? null : r.source === "make" ? V("Tự sản xuất", "In-house") : r.source === "buy" ? V("Mua ngoài", "Bought") : r.source || "—");
const mon = (m: string | null) => (m ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : "");
const dmy = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const LABEL: Record<Status, [string, string]> = { short: ["Thiếu", "Short"], excess: ["Dư", "Excess"], ok: ["Đủ", "Covered"], none: ["Không cần", "No demand"], nobom: ["Chưa có BOM", "No BOM"] };

function Chip({ s }: { s: Status }) { return <span className={`mz-chip ${s}`}>{V(...LABEL[s])}</span>; }
function CoverText({ c }: { c: Pick<Cover, "status" | "firstShort" | "coverTo"> }) {
  if (c.status === "none" || c.status === "nobom") return <>—</>;
  if (!c.firstShort) return <>{V("Hết kỳ", "Whole horizon")} ({mon(c.coverTo)})</>;
  if (!c.coverTo) return <b className="mz-red">{V(`Thiếu ngay ${mon(c.firstShort)}`, `Short from ${mon(c.firstShort)}`)}</b>;
  return <>{mon(c.coverTo)} <small>{V(`· thiếu từ ${mon(c.firstShort)}`, `· short from ${mon(c.firstShort)}`)}</small></>;
}
function Pos({ c }: { c: Cover }) {
  if (!c.pos.length) return <>—</>;
  return <span className="mz-pos">{c.pos.slice(0, 4).map((p, i) => <span key={i} className={p.overdue ? "late" : ""} title={`${q0.format(p.qty)} · ETA ${dmy(p.eta)}`}>{p.poNumber} <small>{q0.format(p.qty)} · {dmy(p.eta)}{p.overdue ? V(" · quá hạn", " · overdue") : ""}</small></span>)}{c.pos.length > 4 ? <small>+{c.pos.length - 4} PO</small> : null}</span>;
}

export default function OngoingByMattress() {
  const [data, setData] = useState<MattressData | null>(peekMattress() ?? null), [err, setErr] = useState(""), [loading, setLoading] = useState(peekMattress() === undefined);
  const [q, setQ] = useState(""), [st, setSt] = useState<"all" | Status>("all"), [open, setOpen] = useState<Set<string>>(new Set());
  const [tryN, setTryN] = useState(0);
  useEffect(() => {
    let alive = true; setErr("");
    loadMattressSupply().then((d) => alive && setData(d)).catch((e) => alive && setErr(e instanceof Error ? e.message : String(e))).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [tryN]);
  const rows = data?.rows || [];
  const count = useMemo(() => ({ nobom: rows.filter((r) => r.status === "nobom").length, short: rows.filter((r) => r.status === "short").length, excess: rows.filter((r) => r.status === "excess").length, ok: rows.filter((r) => r.status === "ok").length }), [rows]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (st === "all" || r.status === st) && (!t || `${r.code} ${r.name} ${r.source}`.toLowerCase().includes(t) || r.components.some((c) => `${c.code} ${c.name}`.toLowerCase().includes(t) || c.pos.some((p) => p.poNumber.toLowerCase().includes(t)))));
  }, [rows, q, st]);
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  if (loading) return <div className="po-loading">{V("Đang tải kết quả MRP…", "Loading the MRP result…")}</div>;
  if (err) return <LoadError what="Không tải được dữ liệu theo nệm" error={err} onRetry={() => setTryN((n) => n + 1)} />;
  if (!data) return <section className="po-empty"><strong>{V("Chưa có lần chạy MRP hoàn tất", "No completed MRP run yet")}</strong><span>{V("Chạy MRP để xem nệm nào thiếu hay dư NVL.", "Run MRP to see which mattresses are short or over-supplied.")}</span></section>;
  return (
    <div className="mz-page">
      <p className="mz-note">
        {V(`Theo lần chạy MRP ngày ${dmy(data.runDate)}. Thiếu: hết hàng trong thời gian lead time (đặt mới không kịp). Dư: hàng đang về còn dư sau lead time + ${q1.format(data.excessMonths)} tháng. Không tính PO app đề xuất; PO quá hạn coi như về tháng chạy MRP. NVL dùng chung được tính cho tất cả nệm cùng lúc.`,
          `From the MRP run of ${dmy(data.runDate)}. Short: runs out within the lead time (a new order is too late). Excess: supply on the way still left after lead time + ${q1.format(data.excessMonths)} months. Proposed orders are not counted; overdue POs count in the run month. Shared materials are covered for all mattresses together.`)}
      </p>
      <div className="po-filter-bar">
        <label><Search /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={V("Tìm nệm, NVL, PO…", "Search mattress, material, PO…")} /></label>
      </div>
      <nav className="forecast-subtabs" role="tablist">
        {(["all", "short", "excess", "ok", ...(count.nobom ? ["nobom" as const] : [])] as const).map((k) => (
          <button key={k} type="button" className={st === k ? "active" : ""} onClick={() => setSt(k)}>
            {k === "all" ? V("Tất cả", "All") : V(...LABEL[k])} <b>{k === "all" ? rows.length : count[k]}</b>
          </button>
        ))}
      </nav>
      <section className="po-table-card mz-table">
        <div className="po-table-scroll">
          <table>
            <thead><tr><th>{V("Nệm", "Mattress")}</th><th>NCC</th><th className="num">{V("Forecast TB/tháng", "Avg forecast / month")}</th><th className="num">{V("Tồn thành phẩm", "FG stock")}</th><th>{V("NVL đủ đến", "Materials cover to")}</th><th>{V("Trạng thái", "Status")}</th><th>NVL</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const isOpen = open.has(r.itemId);
                return (
                  <Fragment key={r.itemId}>
                    <tr className={`mz-row ${isOpen ? "open" : ""}`} onClick={() => toggle(r.itemId)}>
                      <td><span className="mz-name">{isOpen ? <ChevronDown /> : <ChevronRight />}<span><b>{r.code}</b><small>{r.name}</small></span></span></td>
                      <td>{r.bundle ? <>{r.source} <span className="mz-tag">{V("đặt theo bộ", "set")}</span></> : srcText(r)}</td>
                      <td className="num">{q1.format(r.avgForecast)}</td>
                      <td className="num">{q0.format(r.stock)}</td>
                      <td><CoverText c={r} /></td>
                      <td><Chip s={r.status} /></td>
                      <td>{r.components.length ? <span className="mz-sum">{r.compShort ? <b className="mz-red">{r.compShort} {V("thiếu", "short")}</b> : null}{r.compExcess ? <b className="mz-amber">{r.compExcess} {V("dư", "excess")}</b> : null}<small>{r.components.length} {V("mã", "items")}</small></span> : <small>{V("Chưa có BOM", "No BOM")}</small>}</td>
                    </tr>
                    {isOpen ? (
                      <tr className="mz-detail"><td colSpan={7}><div className="mz-detail-wrap">
                        {r.components.length ? (
                          <table>
                            <thead><tr><th>{V("Mã NVL", "Material")}</th><th className="num">{V("SL/nệm", "Qty / mattress")}</th><th className="num">{V("Nhu cầu TB/tháng (mọi nệm)", "Avg demand / month (all mattresses)")}</th><th className="num">{V("Tồn", "Stock")}</th><th className="num">{V("Đang về", "On the way")}</th><th>{V("PO · SL · ETA", "PO · qty · ETA")}</th><th>{V("Đủ đến", "Covered to")}</th><th>{V("Trạng thái", "Status")}</th></tr></thead>
                            <tbody>
                              {r.components.map((c) => (
                                <tr key={c.itemId}>
                                  <td><b>{c.code}</b><small>{c.rep ? <span className="mz-tag">{V("đại diện bộ", "set reference")}</span> : c.notCounted ? <span className="mz-tag" title={V("Linh kiện trong bộ Havas, không tính thiếu/dư: bộ tính theo Cover/QPAD", "Havas set part, not counted: the set follows its Cover/QPAD")}>{V("trong bộ · không tính", "in set · not counted")}</span> : c.inSet ? <span className="mz-tag">{V("trong bộ", "in set")}</span> : null}{c.name}{c.sharedBy > 1 ? V(` · dùng chung ${c.sharedBy} nệm`, ` · shared by ${c.sharedBy} mattresses`) : ""}{c.supplier ? ` · ${c.supplier}` : ""}</small></td>
                                  <td className="num">{q4.format(c.qtyPer)}</td>
                                  <td className="num">{q1.format(c.avgDemand)}</td>
                                  <td className="num">{q0.format(c.stock)}</td>
                                  <td className="num">{q0.format(c.onTheWay)}</td>
                                  <td><Pos c={c} /></td>
                                  <td><CoverText c={c} /></td>
                                  <td><Chip s={c.status} /></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : <p className="mz-note">{V("Nệm này chưa có BOM được chọn nên chưa xem được NVL.", "This mattress has no selected BOM, so its materials can't be shown.")}</p>}
                      </div></td></tr>
                    ) : null}
                  </Fragment>
                );
              })}
              {!list.length ? <tr><td colSpan={7} className="mz-empty">{V("Không có nệm nào khớp bộ lọc.", "No mattress matches the filter.")}</td></tr> : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
