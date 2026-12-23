"use client";

import { useCallback, useEffect, useState } from "react";
import type { EntreprisePublique } from "@/lib/entreprises";

/**
 * Données publiques de l'entreprise (annuaire de l'État) : SIREN, effectif, siège, dirigeants.
 * Gratuit. « Ajouter aux contacts » enregistre le dirigeant dans Snap Lead uniquement.
 */
export default function EntreprisePanel({ companyId, isIsp, onAdded }: { companyId: string; isIsp: boolean; onAdded: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<EntreprisePublique[] | null>(null);
  const [open, setOpen] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const search = useCallback(async (term?: string) => {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/companies/${encodeURIComponent(companyId)}/entreprise${term ? `?q=${encodeURIComponent(term)}` : ""}`);
    const d = await res.json().catch(() => ({}));
    setLoading(false);
    setQ(d.q ?? term ?? "");
    setResults(d.results ?? []);
    setOpen(0);
    if (d.error) setError(d.error);
  }, [companyId]);

  useEffect(() => {
    if (!isIsp) search();
  }, [isIsp, search]);

  const add = async (name: string, role: string | null, e: EntreprisePublique) => {
    setInfo(null);
    const res = await fetch(`/api/companies/${encodeURIComponent(companyId)}/contacts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, jobtitle: role ?? "", notes: `Dirigeant déclaré de ${e.name} (SIREN ${e.siren}), annuaire des entreprises.` }),
    });
    const d = await res.json().catch(() => ({}));
    setInfo(res.ok ? `${name} a été ajouté aux contacts de Snap Lead.` : d.error || "Erreur");
    if (res.ok) onAdded();
  };

  return (
    <section className="pub">
      <h3>Entreprise <span className="muted small ro">données publiques, gratuit</span></h3>
      {isIsp && results === null && (
        <p className="muted small">Visiteur derrière un opérateur : l&apos;entreprise n&apos;est pas connue. Vous pouvez chercher un nom si vous la connaissez.</p>
      )}
      <form className="pub-search" onSubmit={(e) => { e.preventDefault(); search(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom de l'entreprise ou SIREN" />
        <button disabled={loading || q.trim().length < 2}>{loading ? "…" : "Chercher"}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {info && <p className="info">{info}</p>}
      {results && !results.length && !error && <p className="muted small">Aucune entreprise trouvée pour « {q} ».</p>}
      <ul className="pub-list">
        {results?.map((e, i) => (
          <li key={e.siren || i}>
            <button className="pub-head" onClick={() => setOpen(open === i ? -1 : i)}>
              <b>{e.name}</b>
              <span className="muted small"> · {[e.city, e.headcount].filter(Boolean).join(" · ")}</span>
            </button>
            {open === i && (
              <div className="pub-body small">
                <div className="muted">
                  SIREN {e.siren}{e.category && ` · ${e.category}`}{e.activityCode && ` · NAF ${e.activityCode}`}
                  {e.created && ` · créée en ${e.created.slice(0, 4)}`}
                  {e.establishments !== null && ` · ${e.establishments} établissement${e.establishments > 1 ? "s" : ""}`}
                </div>
                {e.address && <div>Siège : {e.address}</div>}
                {e.dirigeants.length > 0 && (
                  <ul className="contacts">
                    {e.dirigeants.map((d, k) => (
                      <li key={k} className="contact-row">
                        <div>
                          <span className="contact-name">{d.name}</span>
                          {d.role && <span className="muted"> · {d.role}</span>}
                        </div>
                        {!d.company && <button className="copy-contact" onClick={() => add(d.name, d.role, e)}>Ajouter aux contacts</button>}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="links">
                  <a href={e.url} target="_blank" rel="noreferrer">Fiche officielle</a>
                  <a href={`https://www.pappers.fr/entreprise/${e.siren}`} target="_blank" rel="noreferrer">Pappers</a>
                  <a href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(e.name + " office manager OR DAF OR RH OR services généraux")}`} target="_blank" rel="noreferrer">LinkedIn (décideurs)</a>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
