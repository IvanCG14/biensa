"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n";
import { api } from "@/lib/api";
import type { DeviceRow } from "@/lib/types";
import { Badge } from "@/components/Badge";

export default function DevicesPage() {
  const { t, fmtDate } = useI18n();
  const [rows, setRows] = useState<DeviceRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { api<DeviceRow[]>("/devices").then(setRows).catch(() => setFailed(true)); }, []);
  return (
    <>
      <h1>{t("device.list")}</h1>
      {failed && <p role="alert" className="err">{t("common.error")}</p>}
      {rows === null && !failed && <p>{t("common.loading")}</p>}
      {rows && (
        <div className="table-wrap"><table>
          <thead><tr><th>{t("device.id")}</th><th>{t("subject.status")}</th><th>{t("device.signal")}</th><th>{t("device.backlog")}</th><th>{t("subject.code")}</th></tr></thead>
          <tbody>{rows.map((d) => (
            <tr key={d.device_id}>
              <td><strong>{d.device_id}</strong></td>
              <td><Badge tone={d.st === "online" ? "ok" : "off"}>{t(d.st === "online" ? "device.online" : "device.offline")}</Badge>{d.last_seen_at && <div className="muted">{fmtDate(d.last_seen_at)}</div>}</td>
              <td>{d.rssi !== null ? `${d.rssi} dBm` : "—"}</td><td>{d.backlog ?? "—"}</td>
              <td>{d.subject_code ? <Link href={`/subjects/${d.subject_code}`}>{d.subject_code}</Link> : t("device.unassigned")}</td>
            </tr>))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
