"use client";

import { useCallback, useEffect, useState } from "react";
import { ACTIVITY_TYPES, type Activity, type ActivityType, type Contact } from "@/lib/types";

/**
 * Contacts et suivi des échanges d'une entreprise.
 * Tout est enregistré dans le Radar uniquement (jamais dans HubSpot).
 */

const EMPTY = { name: "", jobtitle: "", email: "", phone: "", linkedin: "", notes: "" };
type Draft = typeof EMPTY;

const typeLabel = (t: ActivityType) => ACTIVITY_TYPES.find((x) => x.id === t)?.label ?? t;
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function dueState(iso: string): "late" | "today" | "later" {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return "today";
  return d < today ? "late" : "later";
}

async function api<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || "Erreur");
  return data as T;
}

export default function CompanyCrm({ companyId, version, onChanged }: { companyId: string; version: number; onChanged: () => void }) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const base = `/api/companies/${encodeURIComponent(companyId)}`;
    const [c, a] = await Promise.all([
      api<{ contacts: Contact[] }>(`${base}/contacts`),
      api<{ activities: Activity[] }>(`${base}/activities`),
    ]);
    setContacts(c.contacts);
    setActivities(a.activities);
  }, [companyId]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load, version]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      {error && <p className="error">{error}</p>}
      <Contacts companyId={companyId} contacts={contacts} run={run} />
      <FollowUp companyId={companyId} contacts={contacts} activities={activities} run={run} />
    </>
  );
}

/* ------------------------------------------------------------------ */

function Contacts({ companyId, contacts, run }: { companyId: string; contacts: Contact[]; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);

  const open = (c?: Contact) => {
    setEditing(c ? c.id : "new");
    setDraft(c ? { name: c.name, jobtitle: c.jobtitle, email: c.email, phone: c.phone, linkedin: c.linkedin, notes: c.notes } : EMPTY);
  };
  const save = () =>
    run(async () => {
      if (editing === "new") await api(`/api/companies/${encodeURIComponent(companyId)}/contacts`, "POST", draft);
      else await api(`/api/contacts/${editing}`, "PATCH", draft);
      setEditing(null);
    });
  const remove = (c: Contact) => {
    if (confirm(`Supprimer le contact ${c.name} du Radar ?`)) run(() => api(`/api/contacts/${c.id}`, "DELETE"));
  };

  const form = (
    <div className="contact-form">
      <div className="row2">
        <label className="field"><span>Nom *</span>
          <input autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Prénom Nom" /></label>
        <label className="field"><span>Fonction</span>
          <input value={draft.jobtitle} onChange={(e) => setDraft({ ...draft, jobtitle: e.target.value })} placeholder="Office manager, DAF…" /></label>
        <label className="field"><span>E-mail</span>
          <input type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></label>
        <label className="field"><span>Téléphone</span>
          <input value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} /></label>
      </div>
      <label className="field"><span>LinkedIn</span>
        <input value={draft.linkedin} onChange={(e) => setDraft({ ...draft, linkedin: e.target.value })} placeholder="https://www.linkedin.com/in/…" /></label>
      <label className="field"><span>Notes</span>
        <textarea rows={2} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} placeholder="Rôle dans la décision, disponibilités…" /></label>
      <div className="actions gap">
        <button className="ghost" onClick={() => setEditing(null)}>Annuler</button>
        <button className="primary" disabled={!draft.name.trim()} onClick={save}>Enregistrer le contact</button>
      </div>
    </div>
  );

  return (
    <section>
      <h3 className="h3-row">
        Contacts <span className="muted small">{contacts.length || ""}</span>
        {editing === null && <button className="add" onClick={() => open()}>+ Ajouter</button>}
      </h3>
      {editing === "new" && form}
      {!contacts.length && editing === null && (
        <p className="muted small">Aucun contact. Ajoutez la personne à appeler, ou copiez un contact HubSpot ci-dessous.</p>
      )}
      <ul className="contacts">
        {contacts.map((c) =>
          editing === c.id ? (
            <li key={c.id}>{form}</li>
          ) : (
            <li key={c.id} className="contact-row">
              <div>
                <span className="contact-name">{c.name}</span>
                {c.jobtitle && <span className="muted small"> · {c.jobtitle}</span>}
                {c.hubspotId && <span className="pill pill-hs" title="Copié depuis HubSpot">HubSpot</span>}
                <div className="small">
                  {c.phone && <a href={`tel:${c.phone.replace(/\s/g, "")}`}>{c.phone}</a>}
                  {c.phone && c.email && " · "}
                  {c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}
                  {c.linkedin && <> · <a href={c.linkedin} target="_blank" rel="noreferrer">LinkedIn</a></>}
                </div>
                {c.notes && <div className="muted small">{c.notes}</div>}
              </div>
              <div className="row-actions">
                <TrackedLink contactId={c.id} />
                <button onClick={() => open(c)}>Modifier</button>
                <button onClick={() => remove(c)}>Supprimer</button>
              </div>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */

function FollowUp({
  companyId, contacts, activities, run,
}: { companyId: string; contacts: Contact[]; activities: Activity[]; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [type, setType] = useState<ActivityType>("appel");
  const [body, setBody] = useState("");
  const [contactId, setContactId] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [author, setAuthor] = useState("");

  useEffect(() => setAuthor(localStorage.getItem("radar_author") || ""), []);

  const add = () =>
    run(async () => {
      localStorage.setItem("radar_author", author);
      await api(`/api/companies/${encodeURIComponent(companyId)}/activities`, "POST", {
        type, body, contactId: contactId || null, dueAt: dueAt ? new Date(`${dueAt}T09:00`).toISOString() : null, author,
      });
      setBody("");
      setDueAt("");
    });

  const todo = activities.filter((a) => a.dueAt && !a.done).sort((a, b) => a.dueAt!.localeCompare(b.dueAt!));
  const history = activities.filter((a) => !a.dueAt || a.done);

  return (
    <section>
      <h3>Suivi</h3>
      <div className="log-form">
        <div className="log-line">
          <select value={type} onChange={(e) => setType(e.target.value as ActivityType)}>
            {ACTIVITY_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
            <option value="">Avec… (facultatif)</option>
            {contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)}
          placeholder="Ce qui s'est dit : besoin, nombre de postes, échéance…" />
        <div className="log-line">
          <label className="inline small">Relance le <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></label>
          <input className="author" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Par" />
          <button className="primary" disabled={!body.trim() && !dueAt} onClick={add}>{dueAt && !body.trim() ? "Programmer" : "Ajouter"}</button>
        </div>
        <p className="muted small hint">Avec une date, l&apos;élément devient une relance à faire ; sinon c&apos;est un échange passé.</p>
      </div>

      {todo.length > 0 && (
        <>
          <div className="sub">À faire</div>
          <ul className="activities">
            {todo.map((a) => (
              <li key={a.id} className={`todo due-${dueState(a.dueAt!)}`}>
                <input type="checkbox" title="Marquer comme fait" onChange={() => run(() => api(`/api/activities/${a.id}`, "PATCH", { done: true }))} />
                <div className="act-body">
                  <div className="act-head">
                    <b>{fmtDate(a.dueAt!)}</b> · {typeLabel(a.type)}
                    {a.contactName && <> avec {a.contactName}</>}
                    {dueState(a.dueAt!) === "late" && <span className="late-tag">en retard</span>}
                  </div>
                  {a.body && <div>{a.body}</div>}
                </div>
                <button className="x" title="Supprimer" onClick={() => confirm("Supprimer cette relance ?") && run(() => api(`/api/activities/${a.id}`, "DELETE"))}>×</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {history.length > 0 && (
        <>
          <div className="sub">Historique</div>
          <ul className="activities">
            {history.map((a) => (
              <li key={a.id}>
                <span className={`act-type t-${a.type}`}>{typeLabel(a.type)}</span>
                <div className="act-body">
                  <div className="act-head muted small">
                    {fmtDateTime(a.dueAt ?? a.createdAt)}
                    {a.contactName && <> · avec {a.contactName}</>}
                    {a.author && <> · {a.author}</>}
                    {a.done && " · relance faite"}
                  </div>
                  {a.body && <div>{a.body}</div>}
                </div>
                <button className="x" title="Supprimer" onClick={() => confirm("Supprimer cet élément du suivi ?") && run(() => api(`/api/activities/${a.id}`, "DELETE"))}>×</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Lien suivi personnel : à coller dans un e-mail ou un message LinkedIn envoyé à ce contact.
 * Quand il l'ouvre, le Radar sait que c'est lui (et reconnaît ensuite son navigateur).
 */
function TrackedLink({ contactId }: { contactId: string }) {
  const [state, setState] = useState<"" | "copie" | "erreur">("");
  const copy = async () => {
    try {
      const d = await fetch(`/api/contacts/${encodeURIComponent(contactId)}/link`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      }).then((r) => r.json());
      if (!d.url) throw new Error();
      try {
        await navigator.clipboard.writeText(d.url);
      } catch {
        window.prompt("Copiez ce lien suivi :", d.url);
      }
      setState("copie");
    } catch {
      setState("erreur");
    }
    setTimeout(() => setState(""), 2500);
  };
  return (
    <button onClick={copy} title="Copie un lien vers snapdesk.co propre à ce contact : quand il l'ouvre, le Radar le reconnaît.">
      {state === "copie" ? "Lien copié ✓" : state === "erreur" ? "Erreur" : "Lien suivi"}
    </button>
  );
}
