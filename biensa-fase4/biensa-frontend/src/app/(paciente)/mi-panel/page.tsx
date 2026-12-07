"use client";
import { useI18n } from "@/i18n";
import { useAuth } from "@/lib/auth";
import { fmtDay, liveState } from "@/lib/patient-series";
import { usePatientLive } from "@/lib/usePatientLive";
import { PatientTrend } from "@/components/PatientTrend";
import styles from "@/components/monitor/monitor.module.css";

export default function MyPanelPage() {
  const { t, fmtNum, fmtDate } = useI18n();
  const { user } = useAuth();
  const p = usePatientLive(user?.subjectCode ?? null);
  const last = p.points.at(-1) ?? null;
  const state = liveState(p.device?.assigned ?? false, p.device?.st ?? null, last, p.fresh);
  const deviceText = state === "none" ? t("patient.deviceNone") : p.device?.st === "online" ? t("patient.deviceOnline") : t("patient.deviceOffline");

  return (
    <>
      <h1>{t("patient.title")}</h1>
      <p className="muted">{t("patient.code", { code: user?.subjectCode ?? "" })}</p>

      {p.notice && (
        <section className={styles.alertBox} role="alert" aria-labelledby="nt">
          <span><strong id="nt">{t("patient.noticeTitle")}</strong>: {t("patient.noticeBody")}</span>
        </section>
      )}

      <section className="panel" aria-labelledby="dv-h">
        <h2 id="dv-h">{t("patient.deviceTitle")}</h2>
        <p className="big" aria-live="polite">{deviceText}</p>
      </section>

      <section className="panel" aria-labelledby="lv-h">
        <h2 id="lv-h">{t("patient.liveTitle")}</h2>
        <div aria-live="polite">
          {state === "ok" && last ? (<>
            <p className={styles.value}>{fmtNum(last.hr ?? 0)}<span className={styles.unit}>{t("vitals.bpm")}</span></p>
            <p className="muted">{t("patient.lastUpdate", { time: fmtDate(new Date(last.t)) })}</p>
          </>) : state === "adjust" ? <p className="notice">{t("patient.adjust")}</p>
            : state === "warmup" ? <p>{t("patient.warmup")}</p>
            : state === "none" || state === "offline" ? <p className="muted">—</p>
            : <p>{t("patient.waiting")}</p>}
        </div>
        <h3>{t("patient.trendTitle")}</h3>
        <PatientTrend points={p.points} />
      </section>

      <section className="panel" aria-labelledby="hs-h">
        <h2 id="hs-h">{t("patient.historyTitle")}</h2>
        {p.days === null ? <p>{t("common.loading")}</p> : p.days.length === 0 ? <p className="muted">{t("patient.historyEmpty")}</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>{t("patient.historyDay")}</th><th>{t("patient.historyMinutes")}</th><th>{t("patient.historyAvg")}</th><th>{t("patient.historyNotice")}</th></tr></thead>
            <tbody>{p.days.map((d) => (
              <tr key={d.day}><td>{fmtDay(d.day)}</td><td>{d.minutes}</td><td>{d.hr_avg !== null ? fmtNum(d.hr_avg, 0) : "—"}</td><td>{d.notice ? t("patient.historyNoticeYes") : "—"}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <p className="notice" role="note">{t("patient.emergency")}</p>
      <p className="muted">{t("alert.disclaimer")}</p>
    </>
  );
}
