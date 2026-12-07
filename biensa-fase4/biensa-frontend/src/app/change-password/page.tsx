"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useI18n, type Key } from "@/i18n";
import { HOME, useAuth } from "@/lib/auth";
import { adoptSession, getAccessToken, type Session } from "@/lib/session";

export default function ChangePasswordPage() {
  const { t } = useI18n();
  const { status, user, logout } = useAuth();
  const router = useRouter();
  const [cur, setCur] = useState(""); const [pw, setPw] = useState(""); const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);

  useEffect(() => { if (status === "authed" && user && !user.mustChange) router.replace(HOME[user.role]); }, [status, user, router]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pw !== pw2) { setErr(t("password.mismatch")); return; }
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/session/change-password", { method: "POST", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${getAccessToken() ?? ""}` },
        body: JSON.stringify({ current_password: cur, new_password: pw }) });
      if (r.ok) { const s = (await r.json()) as Session; adoptSession(s); router.replace(HOME[s.role]); return; }
      const j = (await r.json().catch(() => ({}))) as { code?: string; min?: number };
      const key = `password.err.${j.code}` as Key;
      setErr(j.code && ["too_short", "too_long", "same_as_username", "too_common", "same_as_old", "wrong_current"].includes(j.code) ? t(key, { min: j.min ?? 8 }) : r.status === 401 ? t("auth.expired") : t("common.error"));
    } catch { setErr(t("auth.serverUnreachable")); }
    setCur(""); setPw(""); setPw2(""); setBusy(false);
  }

  if (status !== "authed") return <main className="center" aria-busy="true"><p>{t("auth.sessionCheck")}</p></main>;
  return (
    <main className="center">
      <form className="card" onSubmit={onSubmit} noValidate>
        <h1>{t("password.title")}</h1>
        <p className="muted">{t("password.intro")}</p>
        <label htmlFor="c">{t("password.current")}</label>
        <input id="c" type="password" autoComplete="current-password" required value={cur} onChange={(e) => setCur(e.target.value)} />
        <label htmlFor="n">{t("password.new")}</label>
        <input id="n" type="password" autoComplete="new-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
        <label htmlFor="n2">{t("password.confirm")}</label>
        <input id="n2" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} />
        <div aria-live="assertive" className="err">{err}</div>
        <button className="btn" type="submit" disabled={busy || !cur || !pw || !pw2}>{t("password.save")}</button>
        <button className="btn btn--ghost" type="button" onClick={() => void logout()}>{t("auth.logout")}</button>
      </form>
    </main>
  );
}
