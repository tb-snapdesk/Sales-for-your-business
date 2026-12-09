"use client";

import { useState } from "react";
import type { VisitorRow } from "@/lib/types";

/** Indication concrète pour joindre ce visiteur, de la plus directe à la plus indirecte. */
export function Reach({ v, onNamed }: { v: VisitorRow; onNamed: () => void }) {
  const hs = v.hubspotId ? (
    <div><span className="pill pill-hs" style={{ marginLeft: 0 }}>HubSpot</span>{" "}
      {v.hsOwner ? `suivi par ${v.hsOwner}` : "déjà dans HubSpot"}{v.hsLifecycle ? ` · ${v.hsLifecycle}` : ""}</div>
  ) : null;
  if (v.isIsp) {
    return (
      <span className="muted">
        {v.device === "mobile" ? "Sur téléphone : très difficile à identifier (4G)" : "Pas encore identifiable"}
        {v.keyPageviews ? " — intéressé (pages clés)" : ""}.
        {v.ip && <NameIp ip={v.ip} onNamed={onNamed} />}
      </span>
    );
  }
  const p = v.people.find((x) => x.phone || x.email) ?? v.people[0];
  if (p) {
    return (
      <>
        <div><b>{p.name}</b>{p.jobtitle && <span className="muted"> · {p.jobtitle}</span>}</div>
        <div>
          {p.phone && <a href={`tel:${p.phone.replace(/\s/g, "")}`}>{p.phone}</a>}
          {p.phone && p.email && " · "}
          {p.email && <a href={`mailto:${p.email}`}>{p.email}</a>}
          {!p.phone && !p.email && <span className="muted">coordonnées à compléter</span>}
        </div>
        {v.people.length > 1 && <div className="muted">+ {v.people.length - 1} autre{v.people.length > 2 ? "s" : ""} contact{v.people.length > 2 ? "s" : ""}</div>}
        {hs}
      </>
    );
  }
  const linkedin = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(
    `${v.companyName.replace(/\(.*?\)/g, "")} office manager OR DAF OR RH OR CEO`)}`;
  return (
    <>
      {hs}
      {v.dirigeant && <div>Dirigeant : <b>{v.dirigeant}</b></div>}
      <div>
        <a href={linkedin} target="_blank" rel="noreferrer">Trouver le décideur sur LinkedIn</a>
        {v.domain && <> · <a href={`https://${v.domain.replace(/^www\./, "")}`} target="_blank" rel="noreferrer">site</a></>}
      </div>
    </>
  );
}

/**
 * Nommer une IP à la main quand on sait qui c'est (rendez-vous, appel, e-mail envoyé juste avant…) :
 * toutes les visites de cette IP, passées et futures, passent sous ce nom.
 */
export function NameIp({ ip, onNamed }: { ip: string; onNamed: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ company: "", person: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!open) return <div><button className="link-btn" onClick={() => setOpen(true)}>Je sais qui c&apos;est → nommer cette IP</button></div>;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const res = await fetch("/api/ips", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ip, ...f }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(d.error || "Erreur");
    setOpen(false);
    onNamed();
  };
  return (
    <form className="name-ip" onSubmit={save}>
      <input placeholder="Entreprise" value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} autoFocus />
      <input placeholder="Prénom Nom (facultatif)" value={f.person} onChange={(e) => setF({ ...f, person: e.target.value })} />
      <input placeholder="E-mail (facultatif)" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
      {err && <div className="err">{err}</div>}
      <div>
        <button className="primary" disabled={busy || (!f.company.trim() && !f.email.trim())}>{busy ? "…" : "Enregistrer"}</button>{" "}
        <button type="button" className="ghost" onClick={() => setOpen(false)}>Annuler</button>
      </div>
      <div className="muted">IP {ip} : toutes ses visites passées et futures passeront sous ce nom.</div>
    </form>
  );
}
