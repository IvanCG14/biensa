"use client";
import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n";
import { api, ApiError } from "@/lib/api";
import { validateCedula } from "@/lib/cedula";
import { useRuntimeConfig } from "@/lib/runtime-config";
import { AGE_BANDS, type Community } from "@/lib/types";

const EMPTY = { fullName: "", idType: "cedula", nationalId: "", birthDate: "", phone: "", sex: "", ageBand: "", community: "" };

export default function NewSubjectPage() {
  const { t } = useI18n();
  const { consentLegalPending, consentVersion } = useRuntimeConfig();
  const [f, setF] = useState(EMPTY);
  const [consent, setConsent] = useState(false);
  const [communities, setCommunities] = useState<Community[] | null>(null);
  const [touchedId, setTouchedId] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  useEffect(() => { api<Community[]>("/communities").then(setCommunities).catch(() => setCommunities([])); }, []);

  const idOk = f.idType === "passport" ? f.nationalId.trim().length >= 5 : validateCedula(f.nationalId);
  const canSubmit = !busy && consent && idOk && f.fullName.trim().length >= 3 && f.community !== "";

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ subject_code: string }>("/subjects", { method: "POST", body: JSON.stringify({
        full_name: f.fullName.trim(), id_type: f.idType, national_id: f.nationalId.trim(), birth_date: f.birthDate || null, phone: f.phone.trim() || null,
        sex: f.sex || null, age_band: f.ageBand || null, community_code: f.community, consent_version: consentVersion, consent_data_processing: consent }) });
      setF(EMPTY); setConsent(false); setTouchedId(false);                  // la PII no se queda en memoria tras el alta
      setCreated(r.subject_code);
    } catch (x) {
      const s = x instanceof ApiError ? x.status : 0;
      setErr(s === 409 ? t("subject.duplicate") : s === 403 ? t("subject.communityOutOfScope") : s === 422 ? t("subject.cedulaInvalid") : t("common.error"));
    }
    setBusy(false);
  }

  if (created) return (
    <section aria-live="polite">
      <h1>{t("subject.createdTitle")}</h1>
      <p className="big">{t("subject.created", { code: created })}</p>
      <p><Link className="btn" href={`/subjects/${created}`}>{t("subject.goToSheet")}</Link>{" "}
         <button className="btn btn--ghost" onClick={() => setCreated(null)}>{t("subject.registerAnother")}</button></p>
    </section>
  );
  if (communities && communities.length === 0) return <><h1>{t("subject.new")}</h1><p role="alert">{t("subject.noCommunities")}</p></>;

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <h1>{t("subject.new")}</h1>
      <label htmlFor="fn">{t("subject.fullName")} *</label>
      <input id="fn" autoComplete="off" required value={f.fullName} onChange={set("fullName")} />

      <label htmlFor="it">{t("subject.idType")} *</label>
      <select id="it" value={f.idType} onChange={set("idType")}><option value="cedula">{t("subject.cedula")}</option><option value="passport">{t("subject.passport")}</option></select>

      <label htmlFor="ni">{t("subject.nationalId")} *</label>
      <input id="ni" inputMode={f.idType === "cedula" ? "numeric" : "text"} maxLength={f.idType === "cedula" ? 10 : 20} autoComplete="off" required
             aria-invalid={touchedId && !idOk} aria-describedby="ni-err" value={f.nationalId} onChange={set("nationalId")} onBlur={() => setTouchedId(true)} />
      <div id="ni-err" className="err" aria-live="polite">{touchedId && !idOk && f.idType === "cedula" ? t("subject.cedulaInvalid") : ""}</div>

      <label htmlFor="bd">{t("subject.birthDate")}</label>
      <input id="bd" type="date" max={new Date().toISOString().slice(0, 10)} value={f.birthDate} onChange={set("birthDate")} />
      <label htmlFor="ph">{t("subject.phone")}</label>
      <input id="ph" type="tel" inputMode="tel" maxLength={20} autoComplete="off" value={f.phone} onChange={set("phone")} />

      <label htmlFor="sx">{t("subject.sex")}</label>
      <select id="sx" value={f.sex} onChange={set("sex")}><option value="">{t("common.select")}</option>
        <option value="F">{t("subject.sexF")}</option><option value="M">{t("subject.sexM")}</option><option value="X">{t("subject.sexX")}</option></select>
      <label htmlFor="ab">{t("subject.ageBand")}</label>
      <select id="ab" value={f.ageBand} onChange={set("ageBand")}><option value="">{t("common.select")}</option>{AGE_BANDS.map((b) => <option key={b} value={b}>{b}</option>)}</select>

      <label htmlFor="cm">{t("subject.community")} *</label>
      <select id="cm" required value={f.community} onChange={set("community")}>
        <option value="">{t("common.select")}</option>
        {(communities ?? []).map((c) => <option key={c.code} value={c.code}>{c.name} — {c.parish}, {c.canton}</option>)}
      </select>

      <fieldset className="consent">
        <legend>{t("consent.title")}</legend>
        {consentLegalPending && <p className="notice" role="note">{t("consent.legalPending")}</p>}
        <p>{t("consent.body")}</p>
        <p className="muted">{t("consent.version", { version: consentVersion })}</p>
        <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> {t("consent.accept")}</label>
        {!consent && <p className="muted">{t("consent.required")}</p>}
      </fieldset>

      <div aria-live="assertive" className="err">{err}</div>
      <button className="btn" type="submit" disabled={!canSubmit}>{t("common.save")}</button>
    </form>
  );
}
