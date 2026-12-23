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
      <h3>Action</h3>
      {(next || last) && (
        <p className="small">
          {next && <>Relance prévue le <b>{new Date(next.dueAt!).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })}</b>{next.body && ` : ${next.body}`}<br /></>}
          {last && <span className="muted">Dernier échange : {new Date(last.createdAt).toLocaleDateString("fr-FR")} · {last.body || last.type}{last.author && ` (${last.author})`}</span>}
        </p>
      )}
      <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce qui s'est dit (facultatif) : besoin, nombre de postes, échéance…" />
      <div className="action-row">
        <button className="primary" disabled={busy} onClick={() => send("appel", note || "Appel", { status: toContacted, done: "Appel enregistré." })}>📞 J&apos;ai appelé</button>
        <button className="primary" disabled={busy} onClick={() => send("email", note || "E-mail envoyé", { status: toContacted, done: "E-mail enregistré." })}>✉️ Mail envoyé</button>
        <button className="ghost" disabled={busy}
          onClick={() => confirm("Classer cette entreprise « Pas intéressée » ? Sa carte part dans les archives.") &&
            send("note", note || "Pas intéressé", { status: "pas_interesse", done: "Classée « Pas intéressée »." })}>
          Pas intéressé
        </button>
      </div>
      <div className="action-row">
        <label className="small">Rappeler le <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <button disabled={busy || !date} onClick={() => send("appel", note || "Rappeler", { dueAt: date, done: "Relance programmée." })}>Programmer</button>
        <input className="author" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Votre prénom" />
      </div>
      {msg && <p className="info small">{msg}</p>}
    </section>
  );
}
