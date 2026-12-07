"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useI18n, type Key } from "@/i18n";
import { api } from "@/lib/api";
import { WINDOW_S, nearest, type Point } from "@/lib/series";
import { useMonitor } from "@/lib/useMonitor";
import type { DeviceRow } from "@/lib/types";
import { TrendChart, type SeriesDef } from "@/components/monitor/TrendChart";
import { Vitals } from "@/components/monitor/Vitals";
import styles from "@/components/monitor/monitor.module.css";

const WIN = WINDOW_S * 1000;
const STALE_MS = 5_000;                       // el firmware emite 1 registro/s

export default function MonitorPage() {
  const { t, fmtNum, fmtDate } = useI18n();
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [subject, setSubject] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [frozen, setFrozen] = useState<Point[] | null>(null);
  const [inspectT, setInspectT] = useState<number | null>(null);
  const [ackErr, setAckErr] = useState(false);

  useEffect(() => {
    api<DeviceRow[]>("/devices").then((rows) => {
      const assigned = rows.filter((r) => r.subject_code);
      setDevices(assigned);
      setSubject((prev) => prev ?? (assigned.find((r) => r.st === "online") ?? assigned[0])?.subject_code ?? null);
    }).catch(() => setDevices([]));
  }, []);

  const m = useMonitor(subject);
  const view = paused && frozen ? frozen : m.points;
  const last = view.at(-1) ?? null;
  const tEnd = last?.t ?? m.now;               // eje anclado al último dato: si el flujo se detiene, la traza no “avanza” en falso
  const listed = devices?.find((d) => d.subject_code === subject) ?? null;
  const st = m.device?.st ?? listed?.st ?? null;
  const rssi = m.device?.rssi ?? listed?.rssi ?? null;
  const stale = m.lastRxAt === null ? true : m.now - m.lastRxAt > STALE_MS;

  const pick = (code: string) => { setSubject(code || null); setPaused(false); setFrozen(null); setInspectT(null); };
  const freeze = useCallback(() => { setFrozen(m.points); setPaused(true); }, [m.points]);
  const toggle = () => { if (paused) { setPaused(false); setFrozen(null); setInspectT(null); } else freeze(); };
  const onInspect = useCallback((tt: number | null) => {
    if (tt === null) { if (!paused) setInspectT(null); return; }      // en pausa la inspección se conserva (táctil)
    setInspectT(nearest(view, tt)?.t ?? null);
  }, [view, paused]);
  const onStep = useCallback((dir: -1 | 1) => {
    if (view.length === 0) return;
    if (!paused) freeze();
    const i = inspectT === null ? view.length - 1 : Math.max(0, Math.min(view.length - 1, view.findIndex((p) => p.t === inspectT) + dir));
    setInspectT(view[i].t);
  }, [view, paused, inspectT, freeze]);

  const ack = async (id: number) => {
    setAckErr(false);
    try { await api(`/alerts/${id}/ack`, { method: "POST" }); m.dismissAlert(id); } catch { setAckErr(true); }
  };

  const chartProps = { points: view, tEnd, windowMs: WIN, inspectT, onInspect, onStep };
  const hrSeries: SeriesDef[] = useMemo(() => [
    { key: "ecg", label: "ECG", cls: "s1", get: (p) => p.hrEcg }, { key: "ppg", label: "PPG", cls: "s2", get: (p) => p.hrPpg }], []);
  const at = inspectT !== null ? view.find((p) => p.t === inspectT) ?? null : null;
  const lastTxt = last ? `${t("vitals.hrEcg")}: ${last.hrEcg ?? "—"} ${t("vitals.bpm")}` : t("monitor.noData");

  if (devices === null) return <p>{t("common.loading")}</p>;
  if (devices.length === 0) return <><h1>{t("monitor.title")}</h1><p>{t("monitor.noAssigned")}</p><Link className="btn" href="/subjects">{t("monitor.goSubjects")}</Link></>;

  return (
    <>
      <h1>{t("monitor.title")}</h1>
      <div className={styles.pickers}>
        <label htmlFor="sp">{t("monitor.select")}</label>
        <select id="sp" value={subject ?? ""} onChange={(e) => pick(e.target.value)}>
          {devices.map((d) => <option key={d.device_id} value={d.subject_code ?? ""}>{d.subject_code} · {d.device_id}{d.st === "online" ? ` · ${t("device.online")}` : ""}</option>)}
        </select>
      </div>

      <div className={styles.statusBar} aria-live="polite">
        <span className={`${styles.chip} ${m.link === "live" ? styles.ok : m.link === "closed" ? styles.bad : styles.warn}`}>
          {t(m.link === "live" ? "monitor.linkLive" : m.link === "connecting" ? "monitor.linkConnecting" : m.link === "closed" ? "monitor.linkClosed" : "monitor.reconnecting")}
        </span>
        <span className={`${styles.chip} ${st === "online" ? styles.ok : styles.bad}`}>{t(st === "online" ? "device.online" : "device.offline")}{rssi !== null && ` · ${rssi} dBm`}</span>
        {m.link === "live" && st === "online" && stale && <span className={`${styles.chip} ${styles.warn}`}>{t("monitor.stale")}</span>}
        {st === "offline" && last && <span className={styles.chip}>{t("monitor.lastData", { time: fmtDate(new Date(last.t)) })}</span>}
        {paused && <span className={`${styles.chip} ${styles.warn}`}>{t("monitor.paused")}</span>}
      </div>

      <div aria-live="assertive">
        {m.alerts.map((a) => (
          <div key={a.id} className={styles.alertBox} role="alert">
            <span>{t("alert.new")}: {a.flags.map((f) => t(`flags.${f}` as Key)).join(" · ")}{a.hr_bpm !== null && ` · ${fmtNum(a.hr_bpm)} ${t("vitals.bpm")}`} · {fmtDate(a.ts)}</span>
            <button className="btn" onClick={() => void ack(a.id)}>{t("alert.ack")}</button>
          </div>
        ))}
        {ackErr && <p className="err">{t("common.error")}</p>}
      </div>

      <Vitals last={last} dim={paused || (st === "online" && stale)} />
      <p className="muted">{t("alert.disclaimer")}</p>

      <div className={styles.toolbar}>
        <button className="btn btn--ghost" aria-pressed={paused} onClick={toggle}>{paused ? t("monitor.resume") : t("monitor.pause")}</button>
        <span className="muted">{t("monitor.window", { minutes: WINDOW_S / 60 })} · {t("monitor.inspect")}</span>
      </div>

      <div className={styles.grid}>
        <TrendChart {...chartProps} title={t("monitor.charts.hr")} unit={t("vitals.bpm")} series={hrSeries} minSpan={20} summary={`${t("monitor.charts.hr")}. ${lastTxt}`} />
        <TrendChart {...chartProps} title={t("monitor.charts.rr")} unit={t("vitals.ms")} series={[{ key: "rr", label: "RR", cls: "s1", get: (p) => p.rr }]} minSpan={200} summary={t("monitor.charts.rr")} />
        <TrendChart {...chartProps} title={t("monitor.charts.cv")} unit="%" series={[{ key: "cv", label: "CV", cls: "s1", get: (p) => (p.cv === null ? null : p.cv * 100) }]} minSpan={2} summary={t("monitor.charts.cv")} />
        <TrendChart {...chartProps} title={t("monitor.charts.emg")} unit="RMS" series={[{ key: "emg", label: "EMG", cls: "s1", get: (p) => p.emg, respectInvalid: false }]} minSpan={10} summary={t("monitor.charts.emg")} />
        <TrendChart {...chartProps} title={t("monitor.charts.quality")} unit="/100" series={[{ key: "q", label: "q", cls: "s1", get: (p) => p.q, respectInvalid: false }]} domain={[0, 100]} summary={t("monitor.charts.quality")} />
      </div>

      {at && (
        <div className={styles.readout} aria-live="off">
          <strong>{fmtDate(new Date(at.t))}</strong> — {t("vitals.hrEcg")}: {at.flags.some((f) => f === "LEAD_OFF" || f === "ADC_GAP" || f === "WARMUP") ? "—" : at.hrEcg ?? "—"} · {t("vitals.hrPpg")}: {at.hrPpg ?? "—"} · {t("vitals.rr")}: {at.rr ?? "—"} {t("vitals.ms")} ·{" "}
          {t("vitals.emg")}: {at.emg} · {t("vitals.quality")}: {at.q}{at.flags.length > 0 && <> · {at.flags.filter((f) => f !== "TIME_VALID").map((f) => t(`flags.${f}` as Key)).join(", ")}</>}
        </div>
      )}
    </>
  );
}
