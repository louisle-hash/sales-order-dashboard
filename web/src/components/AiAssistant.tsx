// "Hỏi AI" analyst panel: 1:1 port of the old app's O0e. It calls the same sales-analyst function the old app uses
// (another Supabase project, public key already shipped in the old app) with a summary of the current screen and filters (legacy z2e).
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import Markdown from "react-markdown";
import { Bot, Eraser, LoaderCircle, Send, Sparkles, X } from "lucide-react";
import { currentLocale } from "../lib/i18n";

const AI_URL = "https://mfqptbdjkeggtykjjhgc.supabase.co/functions/v1/sales-analyst";
const AI_KEY = "sb_publishable_2f6lmIwXNFsoJttNXVhzIg_JCrAcIzI";

const SUGGEST: Record<string, { vi: string[]; en: string[] }> = {
  overview: { vi: ["Tóm tắt tình hình kinh doanh hiện tại", "Điểm bất thường lớn nhất cần xử lý là gì?", "So sánh Foam và Mattress"], en: ["Summarize current business performance", "What is the biggest issue to address?", "Compare Foam and Mattress"] },
  sales: { vi: ["Sales nào đang dẫn đầu và vì sao?", "Sales nào cần chú ý nhất?", "Doanh thu đang tập trung vào ai?"], en: ["Which salesperson leads and why?", "Which salesperson needs attention?", "Where is salesperson concentration highest?"] },
  customers: { vi: ["Khách hàng nào quan trọng nhất?", "Rủi ro tập trung khách hàng ra sao?", "Khách hàng nào còn tồn đơn cao?"], en: ["Which customers matter most?", "Assess customer concentration risk", "Which customers carry the most backlog?"] },
  products: { vi: ["Sản phẩm nào đóng góp doanh thu lớn nhất?", "Sản phẩm nào đang suy giảm?", "Sản phẩm nào có tồn đơn cần chú ý?"], en: ["Which products contribute the most revenue?", "Which products are declining?", "Which products have notable backlog?"] },
  matrix: { vi: ["Đọc nhanh ma trận sản phẩm hiện tại", "Nhóm sản phẩm nào đang mạnh nhất?", "Có khoảng trống danh mục nào đáng chú ý?"], en: ["Summarize the current product matrix", "Which product families are strongest?", "Are there notable category gaps?"] },
  masterData: { vi: ["Tóm tắt mức độ hoàn tất Master Data", "Còn sản phẩm nào chưa khai báo?", "Nhóm mẹ nào đang được sử dụng nhiều nhất?"], en: ["Summarize Master Data completeness", "Which products remain undeclared?", "Which parent group is used most?"] },
  geography: { vi: ["Bang nào đóng góp nhiều nhất?", "Rủi ro tập trung địa lý ra sao?"], en: ["Which states contribute most?", "Assess geographic concentration risk"] },
  supplyOverview: { vi: ["Cần dữ liệu gì để lập kế hoạch cung ứng?", "Giải thích luồng S&OP đề xuất"], en: ["What data is required for supply planning?", "Explain the proposed S&OP flow"] },
  forecasting: { vi: ["Cần dữ liệu gì để forecast?", "Nên đo độ chính xác forecast thế nào?"], en: ["What data is required for forecasting?", "How should forecast accuracy be measured?"] },
  forecastSettings: { vi: ["Giải thích hệ số mùa vụ đang cài đặt", "So sánh hệ số cài đặt với Actual năm trước", "Tháng nào cần xem lại hệ số Forecast?"], en: ["Explain the configured seasonality factors", "Compare configured factors with prior-year actuals", "Which monthly Forecast factors need review?"] },
  bom: { vi: ["Cần những trường nào trong BOM?", "BOM ảnh hưởng MRP như thế nào?"], en: ["Which fields are required in the BOM?", "How does the BOM affect MRP?"] },
  demand: { vi: ["Giải thích cách tính Demand BOM cấp 1", "Raw Good nào có nhu cầu lớn nhất?", "Forecast nào chưa liên kết được với BOM?"], en: ["Explain the level-one BOM Demand calculation", "Which Raw Goods have the highest demand?", "Which Forecast items are not linked to a BOM?"] },
  inventory: { vi: ["Cần dữ liệu tồn kho nào?", "Giải thích tồn khả dụng và ngày phủ"], en: ["Which inventory fields are required?", "Explain available stock and days of cover"] },
  ongoing: { vi: ["Hai format ongoing sẽ được gộp thế nào?", "Cần khóa nào để loại trùng?"], en: ["How will the two ongoing formats be unified?", "Which keys are required for deduplication?"] },
  mrp: { vi: ["MRP cần những nguồn dữ liệu nào?", "Giải thích các loại đề xuất MRP"], en: ["Which data sources does MRP require?", "Explain the MRP recommendation types"] },
  supplierPricing: { vi: ["Cần chuẩn hóa gì trước khi so sánh giá?", "Cách tính cơ hội tiết kiệm NCC"], en: ["What must be normalized before price comparison?", "How should supplier savings be calculated?"] },
  dataManagement: { vi: ["Lỗi dữ liệu nghiêm trọng nhất là gì?", "Dữ liệu hiện được cập nhật đến đâu?", "Giải thích các KPI chính"], en: ["What is the most serious data issue?", "How current is the data?", "Explain the main KPIs"] },
  accountManagement: { vi: ["Giải thích các vai trò truy cập", "Ai được phép nhập dữ liệu?"], en: ["Explain the access roles", "Who can import data?"] },
};

export interface AiContext { page: { id: string; label: string }; scope: { rowCount: number; [k: string]: unknown }; dataRevision: { revision: number; updatedAt: string }; [k: string]: unknown }
interface Msg { id: string; role: "assistant" | "user"; content: string; pending?: boolean; error?: boolean }
const welcome = (vi: boolean): Msg => ({ id: "welcome", role: "assistant", content: vi ? "Tôi đang đọc số liệu tổng hợp của màn hình và bộ lọc hiện tại. Hãy chọn một câu hỏi gợi ý hoặc hỏi trực tiếp về doanh thu, khách hàng, sales, sản phẩm và tồn đơn." : "I am reading the aggregated data for the current screen and filters. Choose a suggested question or ask directly about revenue, customers, salespeople, products, or backlog." });
function errorText(e: unknown, vi: boolean) {
  if (e instanceof DOMException && e.name === "AbortError") return "";
  const n = e instanceof Error ? e.message : String(e);
  if (/Cloudflare Workers AI.*(not configured|credentials)|configuration/i.test(n)) return vi ? "AI miễn phí chưa được kết nối. Quản trị viên cần thêm Cloudflare Account ID và API token vào Supabase." : "The free AI service is not connected. An administrator must add the Cloudflare Account ID and API token to Supabase.";
  if (/free allocation|rate limit|too many requests/i.test(n)) return vi ? "Đã đạt hạn mức AI miễn phí hoặc gửi quá nhiều yêu cầu. Hãy thử lại sau khi hạn mức được làm mới." : "The free AI allocation or request limit has been reached. Try again after the limit resets.";
  if (/empty response/i.test(n)) return vi ? "AI chưa trả về nội dung. Hãy thử hỏi ngắn gọn hơn." : "AI returned no content. Try a shorter question.";
  return vi ? "Không thể kết nối dịch vụ phân tích AI. Kiểm tra cấu hình Supabase rồi thử lại." : "The AI analysis service could not be reached. Check the Supabase configuration and try again.";
}
async function ask(body: unknown, signal: AbortSignal, onDelta: (all: string) => void): Promise<string> {
  const a = await fetch(AI_URL, { method: "POST", headers: { apikey: AI_KEY, "Content-Type": "application/json" }, credentials: "omit", signal, body: JSON.stringify(body) });
  const type = a.headers.get("content-type") || "";
  if (a.ok && type.includes("text/event-stream") && a.body) {
    const reader = a.body.getReader(), dec = new TextDecoder();
    let buf = "", text = "";
    const handle = (chunk: string) => {
      const y = chunk.split(/\r?\n/).filter((s) => s.startsWith("data:")).map((s) => s.slice(5).trim()).join("\n");
      if (!y || y === "[DONE]") return;
      let x: any;
      try { x = JSON.parse(y); } catch { return; }
      if (x.type === "response.output_text.delta" && typeof x.delta === "string") { text += x.delta; onDelta(text); }
      if (x.type === "error") throw new Error("AI provider could not complete the request.");
    };
    for (;;) {
      const { done, value } = await reader.read();
      buf += dec.decode(value, { stream: !done });
      const parts = buf.split(/\r?\n\r?\n/);
      buf = parts.pop() || "";
      parts.forEach(handle);
      if (done) break;
    }
    if (buf.trim()) handle(buf);
    if (!text.trim()) throw new Error("The AI service returned an empty response.");
    return text.trim();
  }
  const l = await a.json().catch(() => ({}));
  if (!a.ok) throw new Error(typeof l.error === "string" ? l.error : `AI analysis request failed (${a.status}).`);
  if (typeof l.answer !== "string" || !l.answer.trim()) throw new Error("The AI service returned an empty response.");
  return l.answer.trim();
}
const fmt2 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
function money(e: string) {
  const t = e.replace(/[\s\u00a0\u202f]/g, ""), n = t.lastIndexOf(","), r = t.lastIndexOf("."), a = Math.max(n, r);
  let i = t, l = "";
  if (a >= 0) { const f = t.length - a - 1, p = t[a], m = t.split(p).length - 1, g = p === "," ? r >= 0 : n >= 0; if (f > 0 && f <= 2 && (g || m === 1)) { i = t.slice(0, a); l = t.slice(a + 1).replace(/\D/g, ""); } }
  const u = i.replace(/\D/g, "");
  if (!u) return `$${e}`;
  const d = +`${u}.${l || "0"}`;
  return Number.isFinite(d) ? `$${fmt2.format(d)}` : `$${e}`;
}
/** Normalises the AI's number formats to en-US (legacy w0e). */
const tidy = (e: string) => e
  .replace(/\$\s*([0-9](?:[0-9\s\u00a0\u202f.,]*[0-9])?)/g, (_, n) => money(n))
  .replace(/\b(\d+(?:[.,]\d+)?)\s*%/g, (_, n) => `${n.replace(",", ".")}%`)
  .replace(/\b\d{1,3}(?:[\s\u00a0\u202f]\d{3})+\b/g, (t) => Number(t.replace(/[\s\u00a0\u202f]/g, "")).toLocaleString("en-US"))
  .replace(/\b\d{1,3}(?:\.\d{3})+\b/g, (t) => Number(t.replace(/\./g, "")).toLocaleString("en-US"))
  .replace(/\b\d{4,}\b/g, (t) => { const n = Number(t); return n >= 1900 && n <= 2100 ? t : n.toLocaleString("en-US"); });

export class SafeAi extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error("AI analyst panel failed safely.", e); }
  render() { return this.state.failed ? null : this.props.children; }
}

export default function AiAssistant({ page, context }: { page: string; context: AiContext }) {
  const locale = currentLocale(), vi = locale === "vi";
  const [open, setOpen] = useState(false), [q, setQ] = useState(""), [msgs, setMsgs] = useState<Msg[]>(() => [welcome(vi)]), [busy, setBusy] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null), input = useRef<HTMLTextAreaElement>(null), list = useRef<HTMLDivElement>(null), ctrl = useRef<AbortController | null>(null);
  const suggestions = (SUGGEST[page] || SUGGEST.overview)[locale];
  const updated = new Intl.DateTimeFormat(vi ? "vi-VN" : "en-US", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(context.dataRevision.updatedAt));
  useEffect(() => { setMsgs([welcome(vi)]); setQ(""); }, [vi]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [open]);
  useEffect(() => { const last = msgs[msgs.length - 1]; if (last?.role === "user" || last?.pending) list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);
  useEffect(() => () => ctrl.current?.abort(), []);
  const close = () => { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); };
  const clear = () => { ctrl.current?.abort(); setBusy(false); setMsgs([welcome(vi)]); setQ(""); input.current?.focus(); };
  const send = async (text?: string) => {
    const question = (text ?? q).trim().slice(0, 1200);
    if (!question || busy) return;
    const id = `assistant-${Date.now()}`;
    const history = msgs.filter((m) => m.id !== "welcome" && !m.error && !m.pending).slice(-8).map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { id: `user-${Date.now()}`, role: "user", content: question }, { id, role: "assistant", content: "", pending: true }]);
    setQ(""); setBusy(true);
    const c = new AbortController(); ctrl.current = c;
    try {
      const answer = await ask({ locale, question, history, context }, c.signal, (all) => setMsgs((m) => m.map((x) => (x.id === id ? { ...x, content: all } : x))));
      setMsgs((m) => m.map((x) => (x.id === id ? { ...x, content: answer, pending: false } : x)));
    } catch (e) {
      const t = errorText(e, vi);
      setMsgs((m) => (t ? m.map((x) => (x.id === id ? { ...x, content: t, pending: false, error: true } : x)) : m.filter((x) => x.id !== id)));
    } finally {
      if (ctrl.current === c) ctrl.current = null;
      setBusy(false);
    }
  };
  return (
    <>
      <button ref={launcher} type="button" className="ai-launcher" title={vi ? "Hỏi AI" : "Ask AI"} aria-label={vi ? "Mở trợ lý phân tích AI" : "Open AI analysis assistant"} aria-expanded={open} aria-controls="ai-analyst-panel" onClick={() => setOpen(true)}>
        <Bot aria-hidden="true" /><span className="ai-launcher-label">{vi ? "Hỏi AI" : "Ask AI"}</span>
      </button>
      {open ? (
        <div className="ai-backdrop" data-no-i18n>
          <section id="ai-analyst-panel" className="ai-panel" role="complementary" aria-labelledby="ai-analyst-title" aria-describedby="ai-analyst-description">
            <header className="ai-header">
              <div className="ai-brand-mark" aria-hidden="true"><Sparkles /></div>
              <div>
                <span>{vi ? "AMERICAN STAR · TRỢ LÝ DỮ LIỆU" : "AMERICAN STAR · DATA ASSISTANT"}</span>
                <h2 id="ai-analyst-title">{vi ? "Phân tích cùng AI" : "Analyze with AI"}</h2>
                <p id="ai-analyst-description">{vi ? "Trả lời dựa trên dữ liệu đang hiển thị" : "Answers from the data currently in view"}</p>
              </div>
              <div className="ai-header-actions">
                <button type="button" onClick={clear} aria-label={vi ? "Xóa cuộc trò chuyện" : "Clear conversation"} title={vi ? "Xóa cuộc trò chuyện" : "Clear conversation"}><Eraser /></button>
                <button type="button" onClick={close} aria-label={vi ? "Đóng trợ lý AI" : "Close AI assistant"}><X /></button>
              </div>
            </header>
            <div className="ai-context-strip" aria-label={vi ? "Ngữ cảnh phân tích hiện tại" : "Current analysis context"}>
              <span className="ai-context-live"><i />{vi ? "NGỮ CẢNH ĐANG PHÂN TÍCH" : "ACTIVE ANALYSIS CONTEXT"}</span>
              <strong>{context.page.label}</strong>
              <span>{context.scope.rowCount.toLocaleString("en-US")} {vi ? "dòng" : "rows"}</span>
              <span>R{context.dataRevision.revision} · {updated}</span>
            </div>
            <div className="ai-messages" ref={list} aria-live="polite" aria-busy={busy}>
              {msgs.map((m) => (
                <article key={m.id} className={`ai-message ${m.role}${m.error ? " error" : ""}${m.pending ? " loading" : ""}`}>
                  {m.role === "assistant" ? (m.pending ? <LoaderCircle aria-hidden="true" /> : <Bot aria-hidden="true" />) : null}
                  <div>
                    <b>{m.role === "assistant" ? (vi ? "Trợ lý AI" : "AI analyst") : vi ? "Bạn" : "You"}</b>
                    <div className="ai-message-body">
                      {m.role === "assistant" && !m.error ? <Markdown>{tidy(m.content || (vi ? "Đang bắt đầu phân tích…" : "Starting the analysis…"))}</Markdown> : <p>{m.content || (vi ? "Đang bắt đầu phân tích…" : "Starting the analysis…")}</p>}
                    </div>
                  </div>
                </article>
              ))}
            </div>
            <div className="ai-suggestions" aria-label={vi ? "Câu hỏi gợi ý" : "Suggested questions"}>
              {suggestions.map((s) => <button key={s} type="button" onClick={() => void send(s)} disabled={busy}><Sparkles />{s}</button>)}
            </div>
            <form className="ai-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <label htmlFor="ai-question">{vi ? "Câu hỏi phân tích" : "Analysis question"}</label>
              <div>
                <textarea ref={input} id="ai-question" value={q} maxLength={1200} rows={2} placeholder={vi ? "Ví dụ: Sản phẩm nào đang giảm doanh thu nhưng tồn đơn cao?" : "Example: Which products have declining revenue but high backlog?"} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
                <button type="submit" disabled={busy || !q.trim()} aria-label={vi ? "Gửi câu hỏi" : "Send question"}>{busy ? <LoaderCircle className="spin" /> : <Send />}</button>
              </div>
              <small>{vi ? "Enter để gửi · Shift+Enter để xuống dòng · AI có thể sai, hãy đối chiếu số liệu" : "Enter to send · Shift+Enter for a new line · AI may be wrong; verify the figures"}</small>
            </form>
          </section>
        </div>
      ) : null}
    </>
  );
}
