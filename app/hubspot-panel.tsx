"use client";

import { useEffect, useState } from "react";
import type { HsCompany, HsContact } from "@/lib/hubspot";

type State =
  | { state: "loading" }
  | { state: "not_configured" }
  | { state: "error"; error: string }
  | { state: "linked"; mode: string; company: HsCompany; contacts: HsContact[]; visitors: HsContact[] }
  | { state: "unlinked"; mode: string; candidates: HsCompany[]; visitors: HsContact[] };

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "jamais";

function Lifecycle({ c }: { c: HsCompany }) {
  if (!c.lifecycleLabel) return null;
  const cls = c.lifecycle === "customer" ? "lc lc-customer" : c.lifecycle === "opportunity" ? "lc lc-opp" : "lc";
  return <span className={cls}>{c.lifecycleLabel}</span>;
}

function ContactList({ contacts, onCopy }: { contacts: HsContact[]; onCopy?: (c: HsContact) => void }) {
  return (
    <ul className="contacts">
      {contacts.map((p) => (
        <li key={p.id}>
          <a href={p.url} target="_blank" rel="noreferrer" className="contact-name">{p.name}</a>
          {p.jobtitle && <span className="muted small"> · {p.jobtitle}</span>}
          <div className="small">
            {p.email && <a href={`mailto:${p.email}`}>{p.email}</a>}
            {p.phone && <> · <a href={`tel:${p.phone.replace(/\s/g, "")}`}>{p.phone}</a></>}
          </div>
          {onCopy && (
            <button className="copy-contact" onClick={() => onCopy(p)} title="Copie ce contact dans Snap Lead (rien n'est modifié dans HubSpot)">
              Copier dans Snap Lead
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function HubSpotPanel({
  companyId, onChanged, onImported,
}: { companyId: string; onChanged: () => void; onImported: () => void }) {
  const [data, setData] = useState<State>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/companies/${encodeURIComponent(companyId)}/hubspot`)
      .then((r) => r.json())
      .then(setData)
      .catch(() => setData({ state: "error", error: "HubSpot injoignable" }));
  }, [companyId]);

  const [info, setInfo] = useState<string | null>(null);

  // Lecture HubSpot → écriture dans Snap Lead uniquement
  const copy = async (c: HsContact) => {
    setError(null);
    setInfo(null);
    const res = await fetch(`/api/companies/${encodeURIComponent(companyId)}/contacts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: c.name, jobtitle: c.jobtitle ?? "", email: c.email ?? "", phone: c.phone ?? "", hubspotId: c.id }),
    });
    const d = await res.json();
    if (res.ok) {
      setInfo(`${c.name} a été ajouté aux contacts de Snap Lead.`);
      onImported();
    } else setInfo(d.error || "Erreur");
  };

  const act = async (body: Record<string, string>) => {
    if (body.action === "unlink" && !confirm("Retirer le lien avec cette fiche HubSpot ? (rien n'est modifié dans HubSpot)")) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/companies/${encodeURIComponent(companyId)}/hubspot`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) setError(d.error || "Erreur");
    else onChanged(); // recharge la fiche et ce panneau
  };

  return (
    <section className="hs">
      <h3>
        HubSpot <span className="muted small ro">lecture seule</span>
        {"mode" in data && data.mode === "mock" && <span className="pill pill-warn">démo</span>}
      </h3>

      {data.state === "loading" && <p className="muted small">Recherche dans HubSpot…</p>}
      {data.state === "not_configured" && (
        <p className="muted small">HubSpot n&apos;est pas encore connecté : ajoutez la variable HUBSPOT_TOKEN dans Vercel.</p>
      )}
      {data.state === "error" && <p className="error">{data.error}</p>}
      {error && <p className="error">{error}</p>}
      {info && <p className="info">{info}</p>}

      {"visitors" in data && data.visitors.length > 0 && (
        <div className="visitors">
          <div className="small"><strong>Visiteurs reconnus</strong> (déjà contacts HubSpot)</div>
          <ContactList contacts={data.visitors} onCopy={copy} />
        </div>
      )}

      {data.state === "linked" && (
        <div className="hs-card">
          {data.company.lifecycle === "customer" && (
            <p className="warn">Déjà client : à voir avec {data.company.ownerName ?? "son responsable"} avant toute prospection.</p>
          )}
          <div className="hs-head">
            <a href={data.company.url} target="_blank" rel="noreferrer" className="hs-name">{data.company.name}</a>
            <Lifecycle c={data.company} />
          </div>
          <div className="hs-meta small">
            <span>Responsable : <b>{data.company.ownerName ?? "personne"}</b></span>
            <span>Affaires : <b>{data.company.deals}</b></span>
            <span>Dernier contact : <b>{date(data.company.lastContacted)}</b></span>
          </div>
          {data.contacts.length ? (
            <ContactList contacts={data.contacts} onCopy={copy} />
          ) : (
            <p className="muted small">Aucun contact rattaché à cette entreprise dans HubSpot.</p>
          )}
          <button className="link-btn" disabled={busy} onClick={() => act({ action: "unlink" })}>Délier</button>
        </div>
      )}

      {data.state === "unlinked" && (
        <div>
          {data.candidates.length > 0 ? (
            <>
              <p className="small">Fiches HubSpot qui pourraient correspondre. « Lier » enregistre le lien dans Snap Lead uniquement :</p>
              <ul className="candidates">
                {data.candidates.map((c) => (
                  <li key={c.id}>
                    <div>
                      <a href={c.url} target="_blank" rel="noreferrer"><b>{c.name}</b></a> <Lifecycle c={c} />
                      <div className="muted small">
                        {[c.domain, c.city, c.ownerName && `suivi par ${c.ownerName}`].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                    <button disabled={busy} onClick={() => act({ action: "link", hubspotId: c.id })}>Lier</button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted small">Aucune fiche HubSpot ne correspond : entreprise inconnue de HubSpot.</p>
          )}
        </div>
      )}
    </section>
  );
}
