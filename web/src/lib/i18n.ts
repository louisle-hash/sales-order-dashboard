// EN / VI switch (legacy "american-star-locale"). Screens are written in Vietnamese, like the old app's vi branch;
// in English mode a DOM translator swaps every text node, placeholder, title and aria-label for the old app's English text
// (i18n-en.json is generated from the old app's code by web/scripts/build-i18n.py), and restores the Vietnamese when switched back.
import dict from "./i18n-en.json";

export type Locale = "vi" | "en";
const KEY = "american-star-locale";
// The old app opened in English unless VI had been chosen; this app opens in Vietnamese unless EN has been chosen.
export const getLocale = (): Locale => (localStorage.getItem(KEY) === "en" ? "en" : "vi");

const exact = new Map(Object.entries((dict as unknown as { exact: Record<string, string> }).exact));
const patterns = (dict as unknown as { patterns: [string, string][] }).patterns.map(([rx, out]) => [new RegExp(rx), out] as const);
const VI = /[À-ỹđĐ]|[A-Za-z]/;
function translate(text: string): string | null {
  const t = text.trim();
  if (!t || !VI.test(t)) return null;
  const hit = exact.get(t);
  let out = hit;
  if (out === undefined) {
    for (const [rx, o] of patterns) {
      const m = rx.exec(t);
      if (m) { out = o.replace(/\$(\d+)/g, (_, i) => translate(m[Number(i)]) ?? m[Number(i)]); break; }
    }
  }
  if (out === undefined) out = pieces(t);
  if (out === undefined) return null;
  const lead = text.match(/^\s*/)![0], trail = text.match(/\s*$/)![0];
  return lead + out + trail;
}

// Text the old app built from several parts arrives here as one string: translate the parts and keep numbers as they are.
const NUM = /^[\d.,%$+\-−–/:×#()\s]+$/;
function pieces(t: string): string | undefined {
  for (const sep of [" · ", ": ", " — "]) {
    if (!t.includes(sep)) continue;
    let hit = false;
    const out = t.split(sep).map((p) => { const x = exact.get(p.trim()) ?? pieces(p.trim()); if (x !== undefined) { hit = true; return x; } return p; }).join(sep);
    return hit ? out : undefined;
  }
  const lead = /^([\d.,%$+\-−]+[KMB]?)\s+(.+)$/.exec(t);
  if (lead) { const x = exact.get(lead[2]) ?? pieces(lead[2]); return x === undefined ? undefined : `${lead[1]} ${x}`; }
  const trail = /^(.+?)\s+(\S+)$/.exec(t);
  if (trail && NUM.test(trail[2])) { const x = exact.get(trail[1]); return x === undefined ? undefined : `${x} ${trail[2]}`; }
  const colon = /^(.+?):$/.exec(t);
  if (colon) { const x = exact.get(colon[1]); return x === undefined ? undefined : `${x}:`; }
  return undefined;
}

const ATTRS = ["placeholder", "title", "aria-label"];
const textOrig = new WeakMap<Text, { vi: string; en: string }>();
const attrOrig = new WeakMap<Element, Map<string, { vi: string; en: string }>>();
let locale: Locale = "vi", observer: MutationObserver | null = null;

function doText(n: Text) {
  const rec = textOrig.get(n), cur = n.data;
  if (rec && cur === rec.en) return;
  const vi = cur, en = translate(vi);
  if (en == null) { textOrig.delete(n); return; }
  textOrig.set(n, { vi, en });
  n.data = en;
}
function doAttr(el: Element, a: string) {
  const v = el.getAttribute(a);
  if (v == null) return;
  let m = attrOrig.get(el);
  const rec = m?.get(a);
  if (rec && v === rec.en) return;
  const en = translate(v);
  if (en == null) { m?.delete(a); return; }
  if (!m) attrOrig.set(el, (m = new Map()));
  m.set(a, { vi: v, en });
  el.setAttribute(a, en);
}
function walk(root: Node) {
  if (root.nodeType === 3) { doText(root as Text); return; }
  if (root.nodeType !== 1) return;
  const el = root as Element;
  if (el.closest("[data-no-i18n]")) return;
  ATTRS.forEach((a) => doAttr(el, a));
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 3) { const p = n.parentElement; if (p && p.tagName !== "SCRIPT" && p.tagName !== "STYLE" && p.tagName !== "TEXTAREA") doText(n as Text); }
    else ATTRS.forEach((a) => doAttr(n as Element, a));
  }
}
function restore(root: Element) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n: Node | null = root; n; n = w.nextNode()) {
    if (n.nodeType === 3) { const r = textOrig.get(n as Text); if (r && (n as Text).data === r.en) (n as Text).data = r.vi; textOrig.delete(n as Text); }
    else { const m = attrOrig.get(n as Element); m?.forEach((r, a) => { if ((n as Element).getAttribute(a) === r.en) (n as Element).setAttribute(a, r.vi); }); attrOrig.delete(n as Element); }
  }
}
function start() {
  if (observer) return;
  walk(document.body);
  observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") doText(m.target as Text);
      else if (m.type === "attributes") doAttr(m.target as Element, m.attributeName!);
      else m.addedNodes.forEach(walk);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
function stop() {
  observer?.disconnect(); observer = null;
  restore(document.body);
}
export function setLocale(l: Locale) {
  locale = l;
  localStorage.setItem(KEY, l);
  document.documentElement.lang = l;
  if (l === "en") start(); else stop();
  window.dispatchEvent(new CustomEvent("american-star-locale-changed"));
}
export function initLocale() { setLocale(getLocale()); }
export const currentLocale = () => locale;
/** A label in the active language (for text sent outside the page, e.g. to the AI). */
export const tr = (vi: string) => (locale === "en" ? translate(vi)?.trim() ?? vi : vi);
