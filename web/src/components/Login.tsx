// Login screen, same markup as the old app (shares its Supabase accounts).
import { useState, type FormEvent } from "react";
import { LogIn, ShieldCheck } from "lucide-react";
import { signIn } from "../lib/supabase";

export default function Login({ onDone, notice }: { onDone: () => void; notice?: string }) {
  const [user, setUser] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await signIn(user, pw);
      onDone();
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      setErr(/invalid login credentials/i.test(m) ? "Tên đăng nhập hoặc mật khẩu không đúng." : "Không thể đăng nhập. Hãy kiểm tra tài khoản và thử lại.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login-page">
      <section className="login-brand" aria-label="American Star">
        <div className="login-mark">AS</div>
        <span>AMERICAN STAR</span>
        <h1>SALES &amp; SUPPLY CHAIN — AMERICANSTARUS</h1>
        <p>Nền tảng phân tích bán hàng và hoạch định cung ứng nội bộ.</p>
        <div className="login-security">
          <ShieldCheck />
          <div>
            <strong>Dữ liệu nội bộ được bảo vệ</strong>
            <small>Chỉ tài khoản đang hoạt động mới được truy cập.</small>
          </div>
        </div>
      </section>
      <section className="login-card" aria-labelledby="login-title">
        <div className="login-heading">
          <span>TÀI KHOẢN HỆ THỐNG</span>
          <h2 id="login-title">Đăng nhập</h2>
          <p>Nhập tài khoản nội bộ do quản trị viên cấp.</p>
        </div>
        {notice && <p className="login-notice" role="status">{notice}</p>}
        <form className="login-form" onSubmit={submit}>
          <label htmlFor="login-username">Tên đăng nhập</label>
          <input id="login-username" type="text" autoComplete="username" spellCheck={false} required value={user} onChange={(e) => setUser(e.target.value)} />
          <label htmlFor="login-password">Mật khẩu</label>
          <input id="login-password" type="password" autoComplete="current-password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} />
          {err && <p className="login-error" role="alert">{err}</p>}
          <button className="primary login-submit" disabled={busy}>
            <LogIn />
            {busy ? "Đang đăng nhập…" : "Đăng nhập"}
          </button>
          <p className="login-recovery-note">Quên mật khẩu? Liên hệ quản trị viên để được cấp lại.</p>
        </form>
        <small className="login-footnote">Tài liệu chỉ được lưu hành nội bộ · Phòng Supply Chain — AMERICANSTARUS</small>
      </section>
    </main>
  );
}
