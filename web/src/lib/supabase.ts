// Supabase access over REST with the signed-in user's session.
// The session is stored under the same localStorage key as the legacy app, so one sign-in covers both.
const DEFAULT_CFG = { url: "https://qkomdvikqfptfdhbedny.supabase.co", anonKey: "sb_publishable_OBhSH1zkOqALXir7D7gVXw_8ZOvNyez" };
export const EMAIL_DOMAIN = "americanstarus.com";

function loadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem("american-star-supabase-config-v2") || "null");
    if (c && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(c.url) && typeof c.anonKey === "string" && c.anonKey) {
      return { url: String(c.url).replace(/\/$/, ""), anonKey: c.anonKey as string };
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_CFG;
}
export const CFG = loadCfg();
export const PROJECT_REF = new URL(CFG.url).hostname.split(".")[0];
const SESSION_KEY = `american-star-auth-v2-${PROJECT_REF}`;

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  token_type: string;
  user: { id: string; email?: string };
}

function norm(t: any): Session | null {
  if (!t || typeof t.access_token !== "string" || typeof t.refresh_token !== "string" || !t.user || typeof t.user.id !== "string") return null;
  const exp = Number(t.expires_in) || 3600;
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_in: exp,
    expires_at: Number(t.expires_at) || Math.floor(Date.now() / 1000) + exp,
    token_type: t.token_type || "bearer",
    user: { id: t.user.id, email: typeof t.user.email === "string" ? t.user.email : undefined },
  };
}
export function readSession(): Session | null {
  try {
    return norm(JSON.parse(localStorage.getItem(SESSION_KEY) || "null"));
  } catch {
    return null;
  }
}
const SETUP_KEY = `${SESSION_KEY}-password-setup`;
function writeSession(s: Session | null) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(SETUP_KEY); }
  window.dispatchEvent(new CustomEvent("american-star-auth-changed"));
}
async function auth(path: string, body: unknown, token?: string) {
  const r = await fetch(`${CFG.url}/auth/v1/${path}`, {
    method: "POST",
    credentials: "omit",
    headers: { apikey: CFG.anonKey, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.message || `Auth error ${r.status}`);
  return j;
}
let refreshing: Promise<Session | null> | null = null;
export async function validSession(): Promise<Session | null> {
  const s = readSession();
  if (!s) return null;
  if (s.expires_at - Math.floor(Date.now() / 1000) > 90) return s;
  refreshing ??= auth("token?grant_type=refresh_token", { refresh_token: s.refresh_token })
    .then((j) => {
      const n = norm(j);
      writeSession(n);
      return n;
    })
    .catch(() => {
      writeSession(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}
/** Invite / recovery links from Supabase land with tokens in the hash (legacy Pde); keep the session and ask for a new password. */
export async function consumeAuthRedirect() {
  const raw = location.hash.replace(/^#/, "");
  if (!raw || raw.startsWith("/")) return null;
  const q = new URLSearchParams(raw), clear = () => history.replaceState(null, "", `${location.pathname}${location.search}`);
  const bad = q.get("error_description");
  if (bad) { clear(); throw new Error(bad); }
  const at = q.get("access_token"), rt = q.get("refresh_token");
  if (!at || !rt) return null;
  const type = q.get("type") || "";
  const r = await fetch(`${CFG.url}/auth/v1/user`, { headers: { apikey: CFG.anonKey, Authorization: `Bearer ${at}` }, credentials: "omit" });
  if (!r.ok) throw new Error(`Could not validate the invitation (${r.status}).`);
  const u = await r.json();
  if (!u?.id) throw new Error("Supabase did not return a valid invited user.");
  const exp = Number(q.get("expires_in")) || 3600;
  const s = norm({ access_token: at, refresh_token: rt, expires_in: exp, expires_at: Number(q.get("expires_at")) || Math.floor(Date.now() / 1000) + exp, token_type: q.get("token_type") || "bearer", user: u });
  if (!s) throw new Error("Supabase did not return a valid invitation session.");
  writeSession(s);
  if (type === "invite" || type === "recovery") localStorage.setItem(SETUP_KEY, "true");
  clear();
  return { session: s, type };
}
export const passwordSetupRequired = () => localStorage.getItem(SETUP_KEY) === "true";
export async function setPassword(password: string) {
  const s = await validSession();
  if (!s) throw new Error("The invitation session has expired.");
  const r = await fetch(`${CFG.url}/auth/v1/user`, { method: "PUT", credentials: "omit", headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error_description || j.msg || j.message || `Auth error ${r.status}`); }
  localStorage.removeItem(SETUP_KEY);
}
export async function signIn(user: string, password: string) {
  const login = user.trim().toLowerCase();
  const s = norm(await auth("token?grant_type=password", { email: login.includes("@") ? login : `${login}@${EMAIL_DOMAIN}`, password }));
  if (!s) throw new Error("Invalid session");
  writeSession(s);
  return s;
}
export async function signOut() {
  const s = readSession();
  try {
    if (s) await auth("logout", {}, s.access_token);
  } catch {
    /* ignore */
  }
  writeSession(null);
  /* U174: data copied into this browser (supply cache, sales rows with prices) does not outlive the session */
  try { for (const name of ["as-supply-cache", "as-sales-cache"]) indexedDB.deleteDatabase(name); } catch { /* ignore */ }
  window.dispatchEvent(new Event("american-star-signed-out"));
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const isMissingRelation = (e: unknown) => e instanceof ApiError && ["PGRST205", "42P01", "PGRST202", "42883", "PGRST200"].includes(e.code || "");

type Opt = { method?: string; body?: unknown; headers?: Record<string, string> };
export async function api<T = any>(path: string, opt: Opt = {}): Promise<{ data: T; headers: Headers }> {
  const s = await validSession();
  if (!s) throw new ApiError("Session expired", 401, "auth");
  const headers: Record<string, string> = { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}`, ...(opt.headers || {}) };
  if (opt.body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(`${CFG.url}${path}`, {
    method: opt.method || "GET",
    headers,
    body: opt.body === undefined ? undefined : JSON.stringify(opt.body),
    cache: "no-store",
    credentials: "omit",
  });
  const text = await r.text();
  let j: any = null;
  try {
    j = text ? JSON.parse(text) : null;
  } catch {
    j = text;
  }
  if (!r.ok) throw new ApiError(String((j && (j.message || j.error)) || `HTTP ${r.status}`), r.status, j?.code);
  return { data: j as T, headers: r.headers };
}
export const rest = <T = any>(q: string, opt?: Opt) => api<T>(`/rest/v1/${q}`, opt).then((r) => r.data);

/** Fetch every row of a query in pages of 1000. With a known total, pages run `parallel` at a time. */
export async function restAll<T = any>(q: string, total?: number, parallel = 6): Promise<T[]> {
  const page = (from: number) => api<T[]>(`/rest/v1/${q}`, { headers: { Range: `${from}-${from + 999}` } }).then((r) => r.data || []);
  if (total != null) {
    const pages = Math.ceil(total / 1000);
    const out: T[][] = [];
    for (let p = 0; p < pages; p += parallel) {
      out.push(...(await Promise.all(Array.from({ length: Math.min(parallel, pages - p) }, (_, k) => page((p + k) * 1000)))));
    }
    return out.flat();
  }
  // Unknown total: the first page also returns the row count, then the other pages load in parallel.
  const first = await api<T[]>(`/rest/v1/${q}`, { headers: { Range: "0-999", Prefer: "count=exact" } });
  const rows = first.data || [];
  const n = Number((first.headers.get("content-range") || "").split("/").pop());
  if (rows.length < 1000) return rows;
  if (!Number.isFinite(n)) { const out = [...rows]; for (let from = 1000; ; from += 1000) { const d = await page(from); out.push(...d); if (d.length < 1000) return out; } }
  const out: T[][] = [rows];
  for (let p = 1; p < Math.ceil(n / 1000); p += parallel) {
    out.push(...(await Promise.all(Array.from({ length: Math.min(parallel, Math.ceil(n / 1000) - p) }, (_, k) => page((p + k) * 1000)))));
  }
  return out.flat();
}

export interface Profile {
  user_id: string;
  email: string;
  full_name: string | null;
  role_key: string;
  is_active: boolean;
}
export interface Access {
  profile: Profile;
  pages: string[];
  salesPersonScope: string;
}
export const ALL_PAGES = [
  "overview", "sales", "customers", "products", "matrix", "geography",
  "supplyOverview", "forecasting", "bom", "demand", "inventory", "ongoing", "mrp", "supplierPricing",
  "masterData", "forecastSettings", "dataManagement", "accountManagement",
];
export async function loadAccess(s: Session): Promise<Access> {
  const uid = encodeURIComponent(s.user.id);
  const p = (await rest<Profile[]>(`user_profiles?select=user_id,email,full_name,role_key,is_active&user_id=eq.${uid}&limit=1`))[0];
  if (!p) throw new Error("Tài khoản chưa được cấp hồ sơ người dùng. Liên hệ quản trị viên.");
  if (!p.is_active) throw new Error("Tài khoản này đã bị khoá.");
  if (p.role_key === "admin") return { profile: p, pages: ALL_PAGES, salesPersonScope: "*" };
  const scopes = await rest<{ scope_type: string; scope_key: string }[]>(
    `user_access_scopes?select=scope_type,scope_key&user_id=eq.${uid}&scope_type=in.(page,salesperson)`,
  );
  return {
    profile: p,
    pages: scopes.filter((x) => x.scope_type === "page").map((x) => x.scope_key),
    salesPersonScope: scopes.find((x) => x.scope_type === "salesperson")?.scope_key || "*",
  };
}
