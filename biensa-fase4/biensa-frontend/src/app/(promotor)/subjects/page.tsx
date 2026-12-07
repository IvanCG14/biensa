"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n";
import { api } from "@/lib/api";
import type { Community, SubjectRow } from "@/lib/types";
import { Badge } from "@/components/Badge";

export default function SubjectsPage() {
  const { t, fmtDate } = useI18n();
  const [communities, setCommunities] = useState<Community[]>([]);
  const [rows, setRows] = useState<SubjectRow[] | null>(null);
  const [community, setCommunity] = useState(""); const [q, setQ] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => { api<Community[]>("/communities").then(setCommunities).catch(() => setFailed(true)); }, []);
  useEffect(() => {
    const id = window.setTimeout(() => {                                   // retardo para no consultar en cada tecla
      const qs = new URLSearchParams(); if (community) qs.set("community", community); if (q.trim()) qs.set("q", q.trim());
      api<SubjectRow[]>(`/subjects${qs.toString() ? `?${qs.toString()}` : ""}`).then((r) => { setRows(r); setFailed(false); }).catch(() => setFailed(true));
    }, 250);
    return () => window.clearTimeout(id);
  }, [community, q]);

  return (
    <>
      <div className="row"><h1>{t("subject.list")}</h1><Link className="btn" href="/subjects/new">{t("subject.new")}</Link></div>
      <div className="filters">
        <label className="sr-only" htmlFor="cm">{t("subject.community")}</label>
        <select id="cm" value={community} onChange={(e) => setCommunity(e.target.value)}>
          <option value="">{t("subject.allCommunities")}</option>
          {communities.map((c) => <option key={c.code} value={c.code}>{c.name} — {c.parish}</option>)}
        </select>
        <label className="sr-only" htmlFor="qq">{t("common.search")}</label>
        <input id="qq" type="search" inputMode="text" placeholder={t("subject.search")} value={q} maxLength={6} onChange={(e) => setQ(e.target.value)} />
      </div>
      {failed && <p role="alert" className="err">{t("common.error")}</p>}
      {rows === null && !failed && <p>{t("common.loading")}</p>}
      {rows?.length === 0 && <p>{communities.length === 0 ? t("subject.noCommunities") : t("subject.empty")}</p>}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("subject.code")}</th><th>{t("subject.community")}</th><th>{t("subject.ageBand")}</th><th>{t("device.id")}</th><th>{t("access.title")}</th><th>{t("subject.enrolled")}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.code}>
                  <td><Link href={`/subjects/${r.code}`}><strong>{r.code}</strong></Link>{r.status === "withdrawn" && <> <Badge tone="warn">{t("subject.withdrawn")}</Badge></>}</td>
                  <td>{r.community_name ?? t("common.none")}</td><td>{r.age_band ?? "—"}</td>
                  <td>{r.device_id ?? t("device.unassigned")}</td>
                  <td>{r.has_user ? t("subject.hasAccess") : t("subject.noAccess")}</td><td>{fmtDate(r.enrolled_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
