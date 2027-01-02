import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { apiBase } from "../api/client";
import { Harbor } from "./Harbor";
import "../styles/account.css";

export function AccountGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<"checking" | "authenticated" | "guest" | "error">("checking");
  const [registering, setRegistering] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const registrationEnabled = window.Config?.registrationEnabled === true;
  const base = apiBase();

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${base}/v1/user`, { signal: controller.signal, cache: "no-store" })
      .then(response => setStatus(response.ok ? "authenticated" : response.status === 401 ? "guest" : "error"))
      .catch(() => { if (!controller.signal.aborted) setStatus("error"); });
    return () => controller.abort();
  }, [base]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const account = String(fields.get("account")).trim();
    const password = String(fields.get("password"));
    if (registering && password !== fields.get("confirmation")) {
      setError("两次输入的密码不一致。");
      return;
    }
    const credentials = !registering && account.includes("@")
      ? { email: account, password }
      : { username: account.toLowerCase(), password };
    setError("");
    setSubmitting(true);
    try {
      const response = await fetch(`${base}/auth/${registering ? "register" : "login"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });
      if (response.ok) {
        form.reset();
        setStatus("authenticated");
      } else if (response.status === 429) {
        setError("尝试次数太多，请稍后重试。");
      } else if (registering && (response.status === 422 || response.status === 409)) {
        setError(await response.text());
      } else {
        setError(registering ? "暂时无法注册，请稍后重试。" : "账号或密码不正确。");
      }
    } catch {
      setError("连接失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  if (status === "authenticated") {
    return <>{children}<a className="account-logout" href={`${base}/auth/logout`}>退出登录</a></>;
  }

  return (
    <main className="account-page">
      <div className="account-shell">
        <aside className="account-harbor" aria-label="EvalHarbor">
          <div className="account-brand">EvalHarbor</div>
          <div className="account-intro">
            <p>智能体评测工作台</p>
            <span>管理测试集、运行评测、回看执行轨迹。</span>
          </div>
          <div className="account-art"><Harbor /></div>
        </aside>
        <section className="account-card" aria-labelledby="account-title">
          <h1 id="account-title">{registering ? "创建账号" : "登录工作区"}</h1>
          <p className="account-description">
            {registering ? "注册后会为你创建独立的评测工作区。" : "使用 EvalHarbor 账号登录。"}
          </p>
        {status === "checking" && <p role="status">正在检查登录状态…</p>}
        {status === "error" && <p role="alert">暂时无法连接服务，请刷新页面重试。</p>}
        {status === "guest" && (
          <form key={String(registering)} onSubmit={submit}>
            <label>账号<input name="account" autoComplete="username" required maxLength={registering ? 32 : 254}
              aria-describedby={registering ? "account-name-hint" : undefined}
              placeholder={registering ? "输入用户名" : "输入账号"}
              pattern={registering ? "[a-zA-Z0-9][a-zA-Z0-9_\\-]{2,31}" : undefined} /></label>
            {registering && <small id="account-name-hint">3–32 位字母、数字、下划线或短横线，首位为字母或数字。</small>}
            <label>密码<input name="password" type="password" required
              aria-describedby={registering ? "account-password-hint" : undefined}
              placeholder="输入密码"
              minLength={registering ? 15 : undefined} maxLength={registering ? 128 : undefined}
              autoComplete={registering ? "new-password" : "current-password"} /></label>
            {registering && <small id="account-password-hint">使用 15–128 位英文字母、数字或符号。</small>}
            {registering && <label>确认密码<input name="confirmation" type="password" required
              placeholder="再次输入密码" autoComplete="new-password" maxLength={128} /></label>}
            {error && <p className="account-error" role="alert">{error}</p>}
            <button className="account-submit" type="submit" disabled={submitting}>
              {submitting ? "正在提交…" : registering ? "注册并登录" : "登录"}
            </button>
            {registrationEnabled && <div className="account-mode">
              <span>{registering ? "已有账号？" : "还没有账号？"}</span>
              <button className="account-switch" type="button" disabled={submitting}
                onClick={() => { setRegistering(!registering); setError(""); }}>
                {registering ? "返回登录" : "注册账号"}
              </button>
            </div>}
          </form>
        )}
        </section>
      </div>
    </main>
  );
}
