"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useI18n, type Key } from "@/i18n";
import { api } from "@/lib/api";
import { Badge } from "@/components/Badge";

type AlertRow = { id: number; subject_code: string; device_id: string; ts: string; ts_valid: boolean; ev: number; types: string[]; hr_bpm: number | null;
  historical: boolean; source: "alert_topic" | "sync_derived"; acknowledged: boolean; ack_at: string | null };
type Page = { items: AlertRow[]; next_before_id: number | null };

export default function AlertsPage() {
  const { t, fmtDate, fmtNum } = useI18n();
  const [status, setStatus] = useState<"pending" | "acked" | "all">("pending");
  const [source, setSource] = useState("");
  const [items, setItems] = useState<AlertRow[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());

  const load = useCallback(async (before?: number) => {
    setLoading(true); setFailed(false);
    const qs = new URLSearchParams({ status, limit: "50" });
    if (source) qs.set("source", source);
    if (before) qs.set("before_id", String(before));
    try {
      const r = await api<Page>(`/alerts?${qs.toString()}`);
      setItems((cur) => (before ? [...cur, ...r.items] : r.items)); setNext(r.next_before_id);
    } catch { setFailed(true); }
    setLoading(false);
  }, [status, source]);
  useEffect(() => { setSel(new Set()); void load(); }, [load]);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pending = items.filter((a) => !a.acknowledged);
  const allSelected = pending.length > 0 && pending.every((a) => sel.has(a.id));
  const ack = async (ids: number[]) => {
    try { await api("/alerts/ack", { method: "POST", body: JSON.stringify({ ids }) }); setSel(new Set()); await load(); }
    catch { setFailed(true); }
  };

  return (
    <>
      <h1>{t("alerts.page")}</h1>
      <p className="muted">{t("alert.disclaimer")}</p>
      <div className="filters">
        <label htmlFor="st">{t("alerts.status")}</label>
        <select id="st" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="pending">{t("alerts.statusPending")}</option><option value="acked">{t("alerts.statusAcked")}</option><option value="all">{t("alerts.statusAll")}</option>
        </select>
        <label htmlFor="so">{t("alerts.source")}</label>
        <select id="so" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">{t("alerts.sourceAll")}</option><option value="alert_topic">{t("alerts.sourceTopic")}</option><option value="sync_derived">{t("alerts.sourceDerived")}</option>
        </select>
        <button className="btn" disabled={sel.size === 0} onClick={() => void ack([...sel])}>{t("alerts.ackSelected", { n: sel.size })}</button>
      </div>
      {failed && <p role="alert" className="err">{t("common.error")}</p>}
      {!loading && items.length === 0 && !failed && <p>{t("alerts.empty")}</p>}
      {items.length > 0 && (
        <div className="table-wrap"><table>
          <thead><tr>
            <th>{pending.length > 0 && <label className="check"><input type="checkbox" checked={allSelected} aria-label={t("alerts.selectAll")}
              onChange={() => setSel(allSelected ? new Set() : new Set(pending.map((a) => a.id)))} /></label>}</th>
            <th>{t("alerts.time")}</th><th>{t("subject.code")}</th><th>{t("alerts.types")}</th><th>{t("alerts.hr")}</th><th>{t("alerts.source")}</th><th />
          </tr></thead>
          <tbody>{items.map((a) => (
            <tr key={a.id}>
              <td>{!a.acknowledged && <label className="check"><input type="checkbox" checked={sel.has(a.id)} onChange={() => toggle(a.id)} aria-label={`${a.subject_code} ${fmtDate(a.ts)}`} /></label>}</td>
              <td>{fmtDate(a.ts)}{!a.ts_valid && <div className="muted">{t("alerts.approxTime")}</div>}</td>
              <td><Link href={`/subjects/${a.subject_code}`}><strong>{a.subject_code}</strong></Link><div className="muted">{a.device_id}</div></td>
              <td>{a.types.map((f) => t(`flags.${f}` as Key)).join(" · ")}{a.ev === 2 && <div className="muted">{t("alerts.reminder")}</div>}</td>
              <td>{a.hr_bpm !== null ? `${fmtNum(a.hr_bpm)} ${t("vitals.bpm")}` : "—"}</td>
              <td><Badge tone={a.source === "alert_topic" ? "ok" : "warn"}>{t(a.source === "alert_topic" ? "alerts.sourceTopic" : "alerts.sourceDerived")}</Badge></td>
              <td>{a.acknowledged ? <span className="muted">{t("alerts.ackedAt", { date: a.ack_at ? fmtDate(a.ack_at) : "" })}</span>
                : <button className="btn btn--ghost" onClick={() => void ack([a.id])}>{t("alert.ack")}</button>}</td>
            </tr>))}
          </tbody>
        </table></div>
      )}
      {loading && <p>{t("common.loading")}</p>}
      {next !== null && !loading && <p><button className="btn btn--ghost" onClick={() => void load(next)}>{t("alerts.loadMore")}</button></p>}
    </>
  );
}
