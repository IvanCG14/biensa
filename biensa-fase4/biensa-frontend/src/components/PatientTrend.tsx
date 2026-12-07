"use client";
import { useI18n } from "@/i18n";
import { trend, type PPoint } from "@/lib/patient-series";
import styles from "./monitor/monitor.module.css";

/** Línea simple de los últimos 5 min. Sin ejes, umbrales ni colores de alarma: solo muestra si los latidos subieron o bajaron. */
export function PatientTrend({ points }: { points: PPoint[] }) {
  const { t } = useI18n();
  const tr = trend(points);
  const W = 600, H = 120, P = 10;
  if (tr.length < 3) return <p className="muted">{t("patient.trendEmpty")}</p>;
  const t0 = tr[0].t, t1 = tr[tr.length - 1].t || t0 + 1;
  const lo = Math.min(...tr.map((p) => p.hr)), hi = Math.max(...tr.map((p) => p.hr));
  const span = Math.max(hi - lo, 20), mid = (hi + lo) / 2;
  const x = (tt: number) => P + ((tt - t0) / Math.max(t1 - t0, 1)) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - (mid - span * 0.6)) / (span * 1.2)) * (H - 2 * P);
  return (
    <>
      <svg className={styles.svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("patient.trendTitle")}>
        <path className={`${styles.line} ${styles.s1}`} d={tr.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.hr).toFixed(1)}`).join("")} />
      </svg>
      <p className="muted">{t("patient.trendHelp")}</p>
    </>
  );
}
