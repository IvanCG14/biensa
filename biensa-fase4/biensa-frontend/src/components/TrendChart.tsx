"use client";
import { useId, type KeyboardEvent, type PointerEvent } from "react";
import { useI18n } from "@/i18n";
import { alertFlags, segments, splitRuns, type Point } from "@/lib/series";
import styles from "./monitor.module.css";

export type SeriesDef = { key: string; label: string; cls: "s1" | "s2"; get: (p: Point) => number | null; respectInvalid?: boolean };
type Props = {
  title: string; unit: string; points: Point[]; series: SeriesDef[]; tEnd: number; windowMs: number;
  domain?: [number, number]; minSpan?: number; inspectT: number | null;
  onInspect: (t: number | null) => void; onStep: (dir: -1 | 1) => void; summary: string;
};
const W = 640, H = 170, L = 46, R = 10, T = 10, B = 22;

export function TrendChart({ title, unit, points, series, tEnd, windowMs, domain, minSpan = 1, inspectT, onInspect, onStep, summary }: Props) {
  const { t, fmtNum } = useI18n();
  const uid = useId().replace(/:/g, "");
  const t0 = tEnd - windowMs;
  const x = (tt: number) => L + ((tt - t0) / windowMs) * (W - L - R);
  const runsBy = series.map((s) => ({ s, runs: splitRuns(points, s.get, { respectInvalid: s.respectInvalid ?? true }) }));
  const vals = runsBy.flatMap(({ runs }) => runs.flat().map((pr) => pr[1]));

  let d0 = 0, d1 = 1;
  if (domain) [d0, d1] = domain;
  else if (vals.length) {
    const lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(hi - lo, minSpan), mid = (lo + hi) / 2;
    d0 = mid - span * 0.6; d1 = mid + span * 0.6;
  }
  const y = (v: number) => T + (1 - (v - d0) / (d1 - d0)) * (H - T - B);
  const digits = d1 - d0 < 10 ? 1 : 0;
  const bands = segments(points).filter((s) => s.end > t0 && s.start < tEnd);
  const marks = points.filter((p) => alertFlags(p).length > 0 && p.t >= t0);
  const at = inspectT !== null ? points.find((p) => p.t === inspectT) ?? null : null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    onInspect(t0 + ((px - L) / (W - L - R)) * windowMs);
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); onStep(-1); }
    if (e.key === "ArrowRight") { e.preventDefault(); onStep(1); }
  };

  return (
    <figure className={styles.figure} tabIndex={0} onKeyDown={onKey}>
      <figcaption>
        <span>{title} <span className={styles.legend}>({unit})</span></span>
        {series.length > 1 && series.map((s) => <span key={s.key} className={`${styles.legend} ${styles[s.cls]}`}><span className={styles.swatch} />{s.label}</span>)}
      </figcaption>
      <svg className={styles.svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} onPointerMove={onMove} onPointerLeave={() => onInspect(null)}>
        <defs>
          <pattern id={`${uid}h`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" fill="rgba(164,22,26,.08)" /><line x1="0" y1="0" x2="0" y2="7" stroke="rgba(164,22,26,.55)" strokeWidth="2" />
          </pattern>
        </defs>
        <line className={styles.axis} x1={L} y1={T} x2={L} y2={H - B} /><line className={styles.axis} x1={L} y1={H - B} x2={W - R} y2={H - B} />
        {[d0, (d0 + d1) / 2, d1].map((v, i) => (
          <g key={i}><line className={styles.axis} x1={L} x2={W - R} y1={y(v)} y2={y(v)} strokeDasharray="2 4" />
            <text className={styles.tick} x={L - 6} y={y(v) + 4} textAnchor="end">{fmtNum(v, digits)}</text></g>
        ))}
        <text className={styles.tick} x={L} y={H - 6}>−{windowMs / 60000} min</text>
        <text className={styles.tick} x={W - R} y={H - 6} textAnchor="end">{t("monitor.now")}</text>

        {bands.map((b, i) => {
          const a = Math.max(x(b.start), L), z = Math.min(x(b.end), W - R);
          return <rect key={i} x={a} y={T} width={Math.max(z - a, 1)} height={H - T - B} fill={b.kind === "invalid" ? `url(#${uid}h)` : "rgba(122,75,0,.14)"}><title>{t(b.kind === "invalid" ? "monitor.markedInvalid" : "monitor.markedMovement")}</title></rect>;
        })}
        {marks.map((p) => <line key={`${p.b}:${p.s}`} className={styles.mark} x1={x(p.t)} x2={x(p.t)} y1={T} y2={H - B} />)}

        {points.length === 0 && <text className={styles.empty} x={W / 2} y={H / 2} textAnchor="middle">{t("monitor.noData")}</text>}
        {runsBy.map(({ s, runs }) => runs.map((r, i) => r.length === 1
          ? <circle key={`${s.key}${i}`} cx={x(r[0][0])} cy={y(r[0][1])} r={2.5} className={styles[s.cls]} fill="currentColor" />
          : <path key={`${s.key}${i}`} className={`${styles.line} ${styles[s.cls]}`} d={r.map(([tt, v], j) => `${j ? "L" : "M"}${x(tt).toFixed(1)} ${y(v).toFixed(1)}`).join("")} />))}

        {at && at.t >= t0 && <line className={styles.cross} x1={x(at.t)} x2={x(at.t)} y1={T} y2={H - B} />}
        {at && series.map((s) => { const v = (s.respectInvalid ?? true) && at.flags.some((f) => f === "LEAD_OFF" || f === "ADC_GAP" || f === "WARMUP") ? null : s.get(at);
          return v === null ? null : <circle key={s.key} cx={x(at.t)} cy={y(v)} r={4} className={styles[s.cls]} fill="currentColor" />; })}
      </svg>
    </figure>
  );
}
