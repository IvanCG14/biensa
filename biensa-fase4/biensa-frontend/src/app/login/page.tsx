"use client";
import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/i18n";
import { useAuth } from "@/lib/auth";
import { LocaleSwitch } from "@/components/LocaleSwitch";

function LoginForm() {
  const { t } = useI18n();
  const { login } = useAuth();
  const reason = useSearchParams().get("reason");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const r = await login(username.trim(), password);
    if (!r.ok) {
      setErr(r.code === "invalid" ? t("auth.invalid") : r.code === "locked" ? t("auth.locked") : r.code === "unreachable" ? t("auth.serverUnreachable") : t("common.error"));
      setPassword(""); setBusy(false);
    }                                                  // en éxito la navegación la hace AuthProvider
  }
  const info = reason === "idle" ? t("auth.idle") : reason === "expired" ? t("auth.expired") : null;

  return (
    <main className="center">
      <form className="card" onSubmit={onSubmit} noValidate>
        <h1>{t("auth.loginTitle")}</h1>
        <p className="muted">{t("app.tagline")}</p>
        {info && <p className="notice" role="status">{info}</p>}
        <label htmlFor="u">{t("auth.username")}</label>
        <input id="u" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
               required value={username} onChange={(e) => setUsername(e.target.value)} />
        <label htmlFor="p">{t("auth.password")}</label>
        <input id="p" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        <div aria-live="assertive" className="err">{err}</div>
        <button className="btn" type="submit" disabled={busy || !username || !password}>{busy ? t("auth.signingIn") : t("auth.login")}</button>
        <LocaleSwitch />
      </form>
    </main>
  );
}

export default function LoginPage() {
  return <Suspense fallback={null}><LoginForm /></Suspense>;
}
