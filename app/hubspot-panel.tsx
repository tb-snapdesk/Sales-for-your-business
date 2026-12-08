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

function ContactList({ contacts }: { contacts: HsContact[] }) {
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
        </li>
      ))}
    </ul>
  );
}

export default function HubSpotPanel({ companyId, onChanged }: { companyId: string; onChanged: () => void }) {
  const [data, setData] = useState<State>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/companies/${encodeURIComponent(companyId)}/hubspot`)
      .then((r) => r.json())
      .then(setData)
      .catch(() => setData({ state: "error", error: "HubSpot injoignable" }));
  }, [companyId]);

  const act = async (body: Record<string, string>) => {
    if (body.action === "unlink" && !confirm("Délier cette entreprise de sa fiche HubSpot ?")) return;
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
        HubSpot
        {"mode" in data && data.mode === "mock" && <span className="pill pill-warn">démo</span>}
      </h3>

      {data.state === "loading" && <p className="muted small">Recherche dans HubSpot…</p>}
      {data.state === "not_configured" && (
        <p className="muted small">HubSpot n&apos;est pas encore connecté : ajoutez la variable HUBSPOT_TOKEN dans Vercel.</p>
      )}
      {data.state === "error" && <p className="error">{data.error}</p>}
      {error && <p className="error">{error}</p>}

      {"visitors" in data && data.visitors.length > 0 && (
        <div className="visitors">
          <div className="small"><strong>Visiteurs reconnus</strong> (déjà contacts HubSpot)</div>
          <ContactList contacts={data.visitors} />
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
            <ContactList contacts={data.contacts} />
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
              <p className="small">Fiches HubSpot qui pourraient correspondre :</p>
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
            <p className="muted small">Cette entreprise n&apos;est pas encore dans HubSpot.</p>
          )}
          <button className="primary" disabled={busy} onClick={() => act({ action: "create" })}>
            {busy ? "…" : "Créer dans HubSpot"}
          </button>
        </div>
      )}
    </section>
  );
}
