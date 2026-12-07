"use client";
import { useI18n, type Key } from "@/i18n";
import { INVALID, hasMovement, isInvalid, type Point } from "@/lib/series";
import styles from "./monitor.module.css";

/** Valores del último registro. Con señal no válida NO se muestra frecuencia cardiaca (evita falsas alarmas); se explica el motivo. */
export function Vitals({ last, dim }: { last: Point | null; dim: boolean }) {
  const { t, fmtNum } = useI18n();
  const invalid = last ? isInvalid(last) : false;
  const hr = last && !invalid ? last.hrEcg : null;
  const reasons = last ? last.flags.filter((f) => INVALID.has(f)) : [];
  const num = (v: number | null, d = 0) => (v === null ? t("vitals.noData") : fmtNum(v, d));
  const cls = `${styles.value} ${dim ? styles.dim : ""}`;
  return (
    <>
      {last && invalid && (
        <div className={styles.invalid} role="alert">
          {t("monitor.signalInvalid")}: {reasons.map((f) => t(`flags.${f}` as Key)).join(" · ")}
        </div>
      )}
      {last && hasMovement(last) && <div className={`${styles.chip} ${styles.warn}`}>{t("monitor.movement")}</div>}
      <div className={styles.vitals}>
        <div className={styles.card}><h3>{t("vitals.hrEcg")}</h3><div className={cls}>{num(hr)}<span className={styles.unit}>{t("vitals.bpm")}</span></div></div>
        <div className={styles.card}><h3>{t("vitals.hrPpg")}</h3><div className={cls}>{num(last && !invalid ? last.hrPpg : null)}<span className={styles.unit}>{t("vitals.bpm")}</span></div></div>
        <div className={styles.card}><h3>{t("vitals.rr")}</h3><div className={cls}>{num(last && !invalid ? last.rr : null)}<span className={styles.unit}>{t("vitals.ms")}</span></div></div>
        <div className={styles.card}><h3>{t("vitals.hrv")}</h3><div className={cls}>{num(last && !invalid && last.cv !== null ? last.cv * 100 : null, 1)}<span className={styles.unit}>%</span></div></div>
        <div className={styles.card}><h3>{t("vitals.emg")}</h3><div className={cls}>{num(last ? last.emg : null)}</div></div>
        <div className={styles.card}><h3>{t("vitals.quality")}</h3><div className={cls}>{num(last ? last.q : null)}<span className={styles.unit}>/100</span></div>
          <meter min={0} max={100} value={last?.q ?? 0} style={{ width: "100%" }} aria-label={t("vitals.quality")} /></div>
      </div>
    </>
  );
}
