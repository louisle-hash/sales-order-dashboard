// Shell helpers ported from the old app: account side panel (legacy C0e) and print snapshots (vC / WI).
import { LogOut, ShieldCheck, UserCircle, X } from "lucide-react";
import { useState } from "react";
import { readSession, type Access } from "../lib/supabase";

export const ROLE_VI: Record<string, string> = { admin: "Quản trị hệ thống", sales_admin: "Quản trị bán hàng", supply_admin: "Quản trị cung ứng", planner: "Nhân viên kế hoạch", sales_user: "Nhân viên bán hàng", viewer: "Người xem" };

export function AccountPanel({ open, access, onClose, onSignOut }: { open: boolean; access: Access; onClose: () => void; onSignOut: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  if (!open) return null;
  const email = access.profile.email || readSession()?.user.email || "";
  return (
    <aside className="account-panel" aria-label="Tài khoản người dùng">
      <header>
        <div><span>TÀI KHOẢN HỆ THỐNG</span><h2>Thông tin truy cập</h2></div>
        <button className="icon" onClick={onClose} aria-label="Đóng"><X /></button>
      </header>
      <div className="account-profile">
        <div className="account-avatar"><UserCircle /></div>
        <strong>{access.profile.full_name || email}</strong>
        <span>{email}</span>
        <div className="account-role"><ShieldCheck /><div><small>Vai trò</small><b>{ROLE_VI[access.profile.role_key] || access.profile.role_key}</b></div></div>
        <p>Quyền truy cập dữ liệu và các màn hình cung ứng sẽ được áp dụng theo vai trò và phạm vi do quản trị viên thiết lập.</p>
        <button className="secondary account-signout" disabled={busy} onClick={async () => { setBusy(true); await onSignOut(); setBusy(false); }}><LogOut />Đăng xuất</button>
      </div>
    </aside>
  );
}

export function clearPrintSnapshots() {
  document.querySelectorAll(".print-chart-snapshot").forEach((e) => e.remove());
}
/** Clone every chart SVG into a static snapshot so charts keep their size on paper. */
export function makePrintSnapshots() {
  clearPrintSnapshots();
  document.querySelectorAll(".recharts-responsive-container").forEach((box, idx) => {
    const svg = box.querySelector("svg.recharts-surface");
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const w = Number(svg.getAttribute("width")) || rect.width, h = Number(svg.getAttribute("height")) || rect.height;
    if (w <= 0 || h <= 0) return;
    const wrap = document.createElement("div");
    wrap.className = "print-chart-snapshot";
    wrap.style.aspectRatio = `${w} / ${h}`;
    const copy = svg.cloneNode(true) as SVGElement;
    if (!copy.getAttribute("viewBox")) copy.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const ids = new Map<string, string>();
    copy.querySelectorAll("[id]").forEach((el) => { const n = `print-chart-${idx}-${el.id}`; ids.set(el.id, n); el.id = n; });
    copy.querySelectorAll("*").forEach((el) => {
      [...el.attributes].forEach((a) => {
        let v = a.value;
        ids.forEach((n, o) => { v = v.replaceAll(`url(#${o})`, `url(#${n})`).replaceAll(`"#${o}"`, `"#${n}"`); if (v === `#${o}`) v = `#${n}`; });
        if (v !== a.value) el.setAttribute(a.name, v);
      });
    });
    copy.removeAttribute("width"); copy.removeAttribute("height");
    copy.setAttribute("preserveAspectRatio", "xMidYMid meet"); copy.setAttribute("aria-hidden", "true");
    wrap.appendChild(copy);
    box.insertAdjacentElement("afterend", wrap);
  });
}
export function printPage() {
  makePrintSnapshots();
  document.body.classList.add("printing");
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => window.print(), 120)));
}
