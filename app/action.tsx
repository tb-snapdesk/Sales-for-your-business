"use client";

import { useCallback, useEffect, useState } from "react";
import type { Activity, ActivityType, Status } from "@/lib/types";

/**
 * Ce que le commercial a fait : un clic, enregistré dans Snap Lead (jamais dans HubSpot).
 * « J'ai appelé » / « Mail envoyé » passent l'entreprise en « Contacté ».
 */
export default function Action({
  companyId, status, onDone,
}: { companyId: string; status: Status; onDone: () => void }) {
  const base = `/api/companies/${encodeURIComponent(companyId)}`;
  const [acts, setActs] = useState<Activity[]>([]);
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [author, setAuthor] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(() => fetch(`${base}/activities`).then((r) => r.json()).then((d) => setActs(d.activities ?? [])), [base]);
  useEffect(() => {
    load();
    setAuthor(localStorage.getItem("radar_author") || "");
  }, [load]);

  const send = async (type: ActivityType, body: string, opts: { dueAt?: string; status?: Status; done: string }) => {
    setBusy(true);
    setMsg(null);
    localStorage.setItem("radar_author", author);
    const res = await fetch(`${base}/activities`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, body, author, dueAt: opts.dueAt ? new Date(`${opts.dueAt}T09:00`).toISOString() : null }),
    });
    if (res.ok && opts.status) {
      await fetch(base, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: opts.status }) });
    }
    setBusy(false);
    if (!res.ok) return setMsg((await res.json().catch(() => ({}))).error || "Erreur");
    setNote("");
    setDate("");
    setMsg(opts.done);
    await load();
    onDone();
  };

  const toContacted: Status | undefined = status === "nouveau" || status === "a_contacter" ? "contacte" : undefined;
  const next = acts.filter((a) => a.dueAt && !a.done).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))[0];
  const last = acts.filter((a) => !a.dueAt || a.done)[0];

  return (
    <section className="blk">
      <h3>Suivi</h3>
      {(next || last) && (
        <p className="small muted">
          {next && <>Rappel le {new Date(next.dueAt!).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}{next.body && ` · ${next.body}`}<br /></>}
          {last && <>Dernier échange le {new Date(last.createdAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })} · {last.body || last.type}{last.author && ` · ${last.author}`}</>}
        </p>
      )}
      <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note" />
      <div className="action-row">
        <button className="btn" disabled={busy} onClick={() => send("appel", note || "Appel", { status: toContacted, done: "Appel enregistré." })}>Appelé</button>
        <button className="btn" disabled={busy} onClick={() => send("email", note || "E-mail envoyé", { status: toContacted, done: "E-mail enregistré." })}>Mail envoyé</button>
        <button className="ghost" disabled={busy}
          onClick={() => confirm("Classer cette entreprise « Pas intéressée » ? Sa carte part dans les archives.") &&
            send("note", note || "Pas intéressé", { status: "pas_interesse", done: "Classée « Pas intéressée »." })}>
          Pas intéressé
        </button>
      </div>
      <div className="action-row">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date de rappel" />
        <button disabled={busy || !date} onClick={() => send("appel", note || "Rappeler", { dueAt: date, done: "Relance programmée." })}>Rappeler</button>
        <input className="author" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Prénom" />
      </div>
      {msg && <p className="info small">{msg}</p>}
    </section>
  );
}
