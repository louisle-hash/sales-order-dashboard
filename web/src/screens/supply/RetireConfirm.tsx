// Louis 2026-12-27: Khai tử is costly to do by mistake. Every Khai tử action goes through this dialog:
// it lists the parts, and the red button only works after the planner ticks the check box.
import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

export interface RetireAsk {
  title: string;
  note?: string;
  items: { key: string; partNumber: string; selling?: boolean }[];
  run: () => void | Promise<void>;
}

export function RetireConfirm({ ask, en, onClose }: { ask: RetireAsk; en: boolean; onClose: () => void }) {
  const [ok, setOk] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancelRef.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const n = ask.items.length, selling = ask.items.filter((i) => i.selling).length;
  return (
    <div className="retire-dialog-backdrop" onClick={onClose}>
      <div className="retire-dialog" role="alertdialog" aria-modal="true" aria-labelledby="retire-dialog-title" onClick={(e) => e.stopPropagation()}>
        <h3 id="retire-dialog-title"><TriangleAlert />{ask.title}</h3>
        <p>{en ? `These ${n} parts will be set to Discontinued and Forecast turned off. They leave the Forecast table and MRP demand.` : `${n} mã dưới đây sẽ chuyển sang Khai tử và tắt Forecast. Các mã sẽ rời khỏi bảng Forecast và nhu cầu MRP.`}</p>
        {ask.note ? <p className="retire-dialog-note">{ask.note}</p> : null}
        {selling ? <p className="retire-dialog-warn">{en ? `${selling} of them still sold recently: last 3 months or the running month (marked).` : `${selling} mã trong số này vẫn có bán gần đây: 3 tháng gần nhất hoặc tháng đang chạy (có đánh dấu).`}</p> : null}
        <ul className="retire-dialog-list">{ask.items.map((i) => <li key={i.key} className={i.selling ? "selling" : ""}>{i.partNumber}{i.selling ? <em>{en ? "still selling" : "đang bán"}</em> : null}</li>)}</ul>
        <label className="retire-dialog-check"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />{en ? `I checked the list and want to discontinue these ${n} parts` : `Tôi đã kiểm tra danh sách và muốn khai tử ${n} mã này`}</label>
        <div className="retire-dialog-actions">
          <button type="button" ref={cancelRef} className="retire-dialog-cancel" onClick={onClose}>{en ? "Cancel" : "Hủy"}</button>
          <button type="button" className="retire-dialog-go" disabled={!ok} onClick={() => { onClose(); void ask.run(); }}>{en ? `Discontinue ${n} parts` : `Khai tử ${n} mã`}</button>
        </div>
      </div>
    </div>
  );
}
