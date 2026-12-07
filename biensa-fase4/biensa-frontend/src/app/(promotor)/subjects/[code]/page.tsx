"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useI18n } from "@/i18n";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { DeviceRow, SubjectDetail, TempCredentials } from "@/lib/types";
import { Badge } from "@/components/Badge";
import { Modal } from "@/components/Modal";

type IdentityData = { id_type: string; national_id: string | null; full_name: string | null; birth_date: string | null; phone: string | null };
const REVEAL_S = 60;                              // la identidad se oculta sola: tabletas compartidas

export default function SubjectSheet() {
  const { code } = useParams<{ code: string }>();
  const { t, fmtDate } = useI18n();
  const { user } = useAuth();
  const [s, setS] = useState<SubjectDetail | null>(null);
  const [available, setAvailable] = useState<DeviceRow[]>([]);
  const [pick, setPick] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [confirm, setConfirm] = useState<"release" | "reset" | null>(null);
  const [cred, setCred] = useState<TempCredentials | null>(null);
  const [copied, setCopied] = useState(false);
  // identidad (4.4)
  const [identity, setIdentity] = useState<IdentityData | null>(null);
  const [idLeft, setIdLeft] = useState(0);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [eReason, setEReason] = useState(""); const [eCode, setECode] = useState(""); const [ePw, setEPw] = useState("");
  const [eErr, setEErr] = useState<string | null>(null); const [eBusy, setEBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<SubjectDetail>(`/subjects/${code}`);
      setS(d); setNotFound(false);
      setAvailable(d.device || d.status !== "active" ? [] : await api<DeviceRow[]>("/devices?available=true"));
    } catch (x) { if (x instanceof ApiError && x.status === 404) setNotFound(true); else setErr(t("common.error")); }
  }, [code, t]);
  useEffect(() => { void load(); }, [load]);

  // Cuenta atrás de la identidad visible; también se oculta al enviar la pestaña a segundo plano
  useEffect(() => {
    if (!identity) return;
    setIdLeft(REVEAL_S);
    const iv = window.setInterval(() => setIdLeft((n) => { if (n <= 1) { setIdentity(null); return 0; } return n - 1; }), 1_000);
    const hide = () => { if (document.visibilityState === "hidden") setIdentity(null); };
    document.addEventListener("visibilitychange", hide);
    return () => { window.clearInterval(iv); document.removeEventListener("visibilitychange", hide); };
  }, [identity]);

  const run = async (fn: () => Promise<void>) => {
    setErr(null);
    try { await fn(); await load(); }
    catch (x) { setErr(x instanceof ApiError && x.status === 409 ? t("device.assignedConflict") : t("common.error")); }
  };
  const assign = () => run(async () => { await api(`/subjects/${code}/assignment`, { method: "POST", body: JSON.stringify({ device_id: pick }) }); setPick(""); });
  const release = () => run(async () => { setConfirm(null); await api(`/subjects/${code}/assignment`, { method: "DELETE" }); });
  const createUser = () => run(async () => setCred(await api<TempCredentials>(`/subjects/${code}/user`, { method: "POST", body: JSON.stringify({}) })));
  const resetUser = () => run(async () => { setConfirm(null); setCred(await api<TempCredentials>(`/subjects/${code}/user/reset-password`, { method: "POST" })); });
  const closeCred = () => { setCred(null); setCopied(false); };
  const copy = async () => { try { await navigator.clipboard.writeText(cred?.temp_password ?? ""); setCopied(true); } catch { /* copiar a mano */ } };

  const reveal = async () => {
    setErr(null);
    try { setIdentity(await api<IdentityData>(`/subjects/${code}/identity`)); }       // queda registrado en la auditoría
    catch (x) { setErr(x instanceof ApiError && x.status === 404 ? t("identity.none") : t("common.error")); }
  };
  const closeErase = () => { setEraseOpen(false); setEReason(""); setECode(""); setEPw(""); setEErr(null); };   // la contraseña no se conserva
  const canSubmitErase = !eBusy && eReason.trim().length >= 10 && eCode.trim().toUpperCase() === code && ePw.length > 0;
  const erase = async () => {
    setEBusy(true); setEErr(null);
    try {
      await api(`/subjects/${code}/identity`, { method: "DELETE", body: JSON.stringify({ reason: eReason.trim(), confirm_code: eCode.trim(), password: ePw }) });
      closeErase(); setIdentity(null); await load();
    } catch (x) {
      const c = x instanceof ApiError ? x.code : undefined;
      setEErr(x instanceof ApiError && x.status === 403 ? t("identity.eraseNotAllowed") : c === "confirm_mismatch" ? t("identity.confirmMismatch")
        : c === "wrong_password" ? t("identity.wrongPassword") : c === "already_erased" ? t("identity.alreadyErased") : t("common.error"));
      setEPw("");
    }
    setEBusy(false);
  };

  if (notFound) return <><h1>{code}</h1><p role="alert">{t("common.none")}</p><Link href="/subjects">{t("common.back")}</Link></>;
  if (!s) return <p>{err ?? t("common.loading")}</p>;
  const online = s.device?.st === "online";
  const withdrawn = s.status === "withdrawn";

  return (
    <>
      <p><Link href="/subjects">← {t("subject.list")}</Link></p>
      <div className="row"><h1>{s.code}</h1><Badge tone={withdrawn ? "warn" : "ok"}>{t(withdrawn ? "subject.withdrawn" : "subject.active")}</Badge></div>
      <div aria-live="assertive" className="err">{err}</div>
      {withdrawn && <p className="notice" role="note">{t("identity.erasedNote")}</p>}

      <section className="panel">
        <dl>
          <dt>{t("subject.community")}</dt><dd>{s.community?.name ?? t("common.none")}</dd>
          <dt>{t("subject.sex")}</dt><dd>{s.sex ? t(s.sex === "F" ? "subject.sexF" : s.sex === "M" ? "subject.sexM" : "subject.sexX") : "—"}</dd>
          <dt>{t("subject.ageBand")}</dt><dd>{s.age_band ?? "—"}</dd>
          <dt>{t("subject.enrolled")}</dt><dd>{fmtDate(s.enrolled_at)}</dd>
        </dl>
      </section>

      {!withdrawn && (
        <section className="panel" aria-labelledby="dev-h">
          <h2 id="dev-h">{t("device.current")}</h2>
          {s.device ? (
            <>
              <p><strong>{s.device.device_id}</strong> <Badge tone={online ? "ok" : "off"}>{t(online ? "device.online" : "device.offline")}</Badge></p>
              <p className="muted">{t("device.assignedSince", { date: fmtDate(s.device.assigned_at) })}{s.device.rssi !== null && <> · {t("device.signal")}: {s.device.rssi} dBm</>}</p>
              <button className="btn btn--ghost" onClick={() => setConfirm("release")}>{t("device.release")}</button>
            </>
          ) : (
            <>
              <p>{t("device.none")}</p>
              {available.length === 0 ? <p className="muted">{t("device.noneAvailable")}</p> : (
                <div className="inline">
                  <label className="sr-only" htmlFor="dv">{t("device.select")}</label>
                  <select id="dv" value={pick} onChange={(e) => setPick(e.target.value)}>
                    <option value="">{t("device.select")}</option>
                    {available.map((d) => <option key={d.device_id} value={d.device_id}>{d.device_id}{d.st === "online" ? ` · ${t("device.online")}` : ""}</option>)}
                  </select>
                  <button className="btn" disabled={!pick} onClick={() => void assign()}>{t("device.assign")}</button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {!withdrawn && (
        <section className="panel" aria-labelledby="acc-h">
          <h2 id="acc-h">{t("access.title")}</h2>
          {s.user ? (
            <>
              <p>{t("access.exists")} <code>{s.user.username}</code> {s.user.must_change_password && <Badge tone="warn">{t("access.pendingFirst")}</Badge>}</p>
              {s.user.must_change_password && s.user.temp_expires_at && <p className="muted">{t("access.expires", { date: fmtDate(s.user.temp_expires_at) })}</p>}
              <button className="btn btn--ghost" onClick={() => setConfirm("reset")}>{t("access.reset")}</button>
            </>
          ) : (<><p>{t("access.none")}</p><button className="btn" onClick={() => void createUser()}>{t("access.create")}</button></>)}
        </section>
      )}

      {!withdrawn && (
        <section className="panel" aria-labelledby="id-h">
          <h2 id="id-h">{t("identity.title")}</h2>
          <p className="muted">{t("identity.audited")}</p>
          {identity ? (
            <>
              <dl>
                <dt>{t("subject.fullName")}</dt><dd>{identity.full_name ?? "—"}</dd>
                <dt>{identity.id_type === "cedula" ? t("subject.cedula") : t("subject.passport")}</dt><dd>{identity.national_id ?? "—"}</dd>
                <dt>{t("subject.birthDate")}</dt><dd>{identity.birth_date ?? "—"}</dd>
                <dt>{t("subject.phone")}</dt><dd>{identity.phone ?? "—"}</dd>
              </dl>
              <p className="muted">{t("identity.hideIn", { s: idLeft })}</p>
              <button className="btn btn--ghost" onClick={() => setIdentity(null)}>{t("common.close")}</button>
            </>
          ) : <button className="btn btn--ghost" onClick={() => void reveal()}>{t("identity.reveal")}</button>}
          {user?.canErase && <p><button className="btn btn--danger" onClick={() => setEraseOpen(true)}>{t("identity.erase")}</button></p>}
        </section>
      )}

      <Modal open={confirm === "release"} title={t("device.release")} onClose={() => setConfirm(null)}>
        <p>{t("device.releaseConfirm", { device: s.device?.device_id ?? "", code: s.code })}</p>
        <div className="inline"><button className="btn" onClick={() => void release()}>{t("common.confirm")}</button><button className="btn btn--ghost" onClick={() => setConfirm(null)}>{t("common.cancel")}</button></div>
      </Modal>
      <Modal open={confirm === "reset"} title={t("access.reset")} onClose={() => setConfirm(null)}>
        <p>{t("access.resetConfirm")}</p>
        <div className="inline"><button className="btn" onClick={() => void resetUser()}>{t("common.confirm")}</button><button className="btn btn--ghost" onClick={() => setConfirm(null)}>{t("common.cancel")}</button></div>
      </Modal>
      <Modal open={cred !== null} persistent title={t("access.tempTitle")} onClose={closeCred}>
        <p>{t("access.tempBody")}</p>
        <dl><dt>{t("access.username")}</dt><dd><code>{cred?.username}</code></dd><dt>{t("auth.password")}</dt><dd><code className="big">{cred?.temp_password}</code></dd></dl>
        {cred && <p className="muted">{t("access.expires", { date: fmtDate(cred.expires_at) })}</p>}
        <div className="inline no-print">
          <button className="btn btn--ghost" onClick={() => void copy()}>{copied ? t("access.copied") : t("access.copy")}</button>
          <button className="btn btn--ghost" onClick={() => window.print()}>{t("common.print")}</button>
          <button className="btn" onClick={closeCred}>{t("access.done")}</button>
        </div>
      </Modal>
      <Modal open={eraseOpen} persistent title={t("identity.erase")} onClose={closeErase}>
        <p className="notice" role="alert">{t("identity.eraseWarn")}</p>
        <div className="form">
          <label htmlFor="er">{t("identity.reason")} *</label>
          <textarea id="er" rows={3} maxLength={500} value={eReason} onChange={(e) => setEReason(e.target.value)} aria-describedby="er-h" />
          <span id="er-h" className="muted">{t("identity.reasonHint")}</span>
          <label htmlFor="ec">{t("identity.eraseConfirm", { code: s.code })}</label>
          <input id="ec" autoComplete="off" autoCapitalize="characters" value={eCode} onChange={(e) => setECode(e.target.value)} />
          <label htmlFor="ep">{t("identity.confirmPassword")}</label>
          <input id="ep" type="password" autoComplete="current-password" value={ePw} onChange={(e) => setEPw(e.target.value)} />
          <div aria-live="assertive" className="err">{eErr}</div>
        </div>
        <div className="inline">
          <button className="btn btn--danger" disabled={!canSubmitErase} onClick={() => void erase()}>{t("identity.erase")}</button>
          <button className="btn btn--ghost" onClick={closeErase}>{t("common.cancel")}</button>
        </div>
      </Modal>
    </>
  );
}
