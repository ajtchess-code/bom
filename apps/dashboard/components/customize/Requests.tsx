"use client";
import { useEffect, useState } from "react";
import { api } from "./shared";
import s from "./customize.module.css";

type Row = { id: string; user_id?: string; kind?: string; name?: string; requested_name?: string; status: string; reviewer_note: string | null; created_at: string };
const words: Record<string, string> = { PENDING: "Waiting for approval", PROCESSING: "Being decided", APPROVED: "Approved", DECLINED: "Declined", CANCELLED: "Cancelled" };
/** What this member has asked for, newest first. */
export default function Requests({ path, me, kinds, round }: { path: string; me: string; kinds?: string[]; round: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    void api<Row[]>(path)
      .then((all) => setRows(all.filter((r) => (!r.user_id || r.user_id === me) && (!kinds || kinds.includes(r.kind ?? "")))))
      .catch(() => setRows([]));
  }, [path, round]);
  if (!rows?.length) return null;
  return (
    <section className={s.requests}>
      <h2>Your requests</h2>
      <ul>
        {rows.slice(0, 12).map((r) => (
          <li key={r.id}>
            {r.kind === "SOUNDBOARD" && r.status === "PENDING" ? <audio controls preload="none" src={`/api/internal/membership/media-requests/${r.id}/preview`} /> : r.kind && r.status === "PENDING" && <img src={`/api/internal/membership/media-requests/${r.id}/preview`} alt="" width="40" height="40" />}
            <span><b>{r.name ?? r.requested_name}</b><small>{new Date(r.created_at).toLocaleDateString()}{r.reviewer_note ? ` · ${r.reviewer_note}` : ""}</small></span>
            <em data-status={r.status}>{words[r.status] ?? r.status}</em>
          </li>
        ))}
      </ul>
    </section>
  );
}
