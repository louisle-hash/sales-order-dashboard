import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import "./styles/new.css";
import App from "./App";
import { initLocale } from "./lib/i18n";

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
