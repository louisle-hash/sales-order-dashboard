import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import "./styles/new.css";
import App from "./App";
import { initLocale } from "./lib/i18n";

// U295: after a deploy, an open tab may ask for a screen chunk that no longer exists. Reload once to get the new build.
addEventListener("vite:preloadError", (e) => {
  const last = Number(sessionStorage.getItem("chunk-reload") || 0);
  if (Date.now() - last > 60000) { e.preventDefault(); sessionStorage.setItem("chunk-reload", String(Date.now())); location.reload(); }
});

initLocale();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// U155: page-header descriptions are clamped to one line; give each the full text as a tooltip.
const HERO_P = ":is(.guide-hero, .supply-hero, .matrix-hero, .master-data-hero, .bom-hero, .live-mrp-hero, .inventory-hero, .forecasting-hero, .forecast-settings-hero, .demand-hero, .account-admin-hero, .po-hero, .plan-module .hero, .mrp-ws-head) p, .mrp-warn span";
let heroTimer = 0;
new MutationObserver(() => {
  clearTimeout(heroTimer);
  heroTimer = window.setTimeout(() => document.querySelectorAll<HTMLElement>(HERO_P).forEach((el) => { const t = el.textContent?.trim() || ""; if (el.title !== t) el.title = t; }), 300);
}).observe(document.body, { childList: true, subtree: true, characterData: true });

// U257: any text cut by the layout (ellipsis or line clamp) shows its full text as a tooltip on hover
addEventListener("mouseover", (ev) => {
  const el = (ev.target as HTMLElement | null)?.closest?.("p, td, th, span, strong, small, b, h2, h3, label, button, dd") as HTMLElement | null;
  if (!el || (el.hasAttribute("title") && el.dataset.cutTip !== "1")) return;
  const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2;
  const txt = (el.innerText || "").trim();
  if (cut && txt && txt.length < 600 && el.clientWidth > 0) { el.title = txt; el.dataset.cutTip = "1"; }
  else if (el.dataset.cutTip === "1") { el.removeAttribute("title"); delete el.dataset.cutTip; }
}, { passive: true });
