// MRP tab "Phân tích PO Havas" (Louis 2027-01-01): Havas open POs only, KPI cards + PO detail (same editable
// goods status / official ETA as Ongoing, stored in po_tracking).
import { useEffect, useState } from "react";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { isEn } from "../../lib/i18n";
import type { PartRow } from "../../lib/partMaster";
import { cachedPo, loadPurchasing, type PoDataset } from "../../lib/purchasing";
import { peekParts, supplyParts } from "../../lib/supplyCommon";
import Ongoing from "./Ongoing";

export const isHavas = (vendor: string) => /havas/i.test(vendor || "");

export default function HavasPo({ canEdit }: { canEdit: boolean }) {
  const V = (vi: string, en: string) => (isEn() ? en : vi);
  const [data, setData] = useState<PoDataset | null>(cachedPo()), [parts, setParts] = useState<PartRow[] | null>(() => peekParts()?.rows ?? null), [err, setErr] = useState(""), [poDone, setPoDone] = useState(!!cachedPo());
  useEffect(() => {
    let on = true;
    loadPurchasing().then((d) => { if (on && d) setData(d); }).catch((e) => on && setErr(e instanceof Error ? e.message : String(e))).finally(() => on && setPoDone(true));
    supplyParts().then((r) => on && setParts(r.rows)).catch((e) => on && setErr(e instanceof Error ? e.message : String(e)));
    return () => { on = false; };
  }, []);
  if (err) return <div className="demand-message error"><TriangleAlert />{err}</div>;
  if (poDone && !data) return <div className="demand-empty"><strong>{V("Chưa có file PO", "No PO file yet")}</strong><span>{V("Nạp file Purchase Order tại Quản trị dữ liệu.", "Load the Purchase Order file in Data management.")}</span></div>;
  if (!data || !parts) return <div className="demand-empty"><RefreshCw className="spin" /><strong>{V("Đang tải PO Havas…", "Loading Havas POs…")}</strong></div>;
  const rows = data.rows.filter((r) => isHavas(r.vendorName));
  return <div className="purchase-order-workspace hv-po"><Ongoing rows={rows} parts={parts} canEdit={canEdit} mode="havas" /></div>;
}
