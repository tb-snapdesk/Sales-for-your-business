"use client";

import { useEffect, useMemo, useState } from "react";
import type { CompanyRow } from "@/lib/types";

type Candidate = { id: string; name: string; title: string | null; hasEmail: boolean; hasPhone: boolean };
type Result = { status: "idle" | "loading" | "done" | "error"; total?: number; people?: Candidate[]; error?: string; added?: number };

export default function ApolloSearch() {
  const [data, setData] = useState<{ configured: boolean; companies: CompanyRow[]; defaultTitles: string[] } | null>(null);
  const [days, setDays] = useState(7);
  const [titles, setTitles] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Record<string, Result>>({});
  const [chosen, setChosen] = useState<Record<string, Set<string>>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    fetch(`/api/apollo?days=${days}`).then((r) => r.json()).then((d) => {
      setData(d);
      setTitles((t) => t || d.defaultTitles.join(", "));
    });
  }, [days]);

  const credits = useMemo(() => Object.values(chosen).reduce((n, s) => n + s.size, 0), [chosen]);
  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const search = async () => {
    setBusy(true);
    setMessage("");
    const list = titles.split(",").map((t) => t.trim()).filter(Boolean);
    for (const id of picked) {
      setResults((r) => ({ ...r, [id]: { status: "loading" } }));
      const res = await fetch("/api/apollo/search", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId: id, titles: list }),
      });
      const d = await res.json().catch(() => ({}));
      setResults((r) => ({ ...r, [id]: res.ok ? { status: "done", total: d.total, people: d.people } : { status: "error", error: d.error || "Erreur" } }));
    }
    setBusy(false);
  };

  const reveal = async () => {
    if (!confirm(`Révéler ${credits} e-mail${credits > 1 ? "s" : ""} ? Cela consomme environ ${credits} crédit${credits > 1 ? "s" : ""} Apollo.`)) return;
    setBusy(true);
    let total = 0;
    for (const [companyId, ids] of Object.entries(chosen)) {
      if (!ids.size) continue;
      const res = await fetch("/api/apollo/reveal", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId, ids: [...ids] }),
      });
      const d = await res.json().catch(() => ({}));
      total += d.added?.length ?? 0;
      setResults((r) => ({ ...r, [companyId]: { ...r[companyId], added: d.added?.length ?? 0, error: res.ok ? undefined : d.error } }));
    }
    setChosen({});
    setBusy(false);
    setMessage(`${total} contact${total > 1 ? "s" : ""} ajouté${total > 1 ? "s" : ""} aux fiches de Snap Lead (rien dans HubSpot).`);
  };

  if (!data) return <p className="muted">Chargement…</p>;

  return (
    <>
      {!data.configured && (
        <section className="card" style={{ borderColor: "#f59e0b" }}>
          <h2>Apollo n&apos;est pas encore branché</h2>
          <p className="small">
            Ajoutez la variable <code>APOLLO_API_KEY</code> dans Vercel (projet salesproject → Settings → Environment Variables),
            avec la clé API créée dans Apollo, puis redéployez. Vous pouvez déjà préparer votre sélection ci-dessous.
          </p>
        </section>
      )}

      <section className="card">
        <h2>1. Choisir les entreprises</h2>
        <p className="small muted">
          Entreprises identifiées ayant visité le site depuis{" "}
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: "auto", display: "inline-block" }}>
            <option value={7}>7 jours</option><option value={14}>14 jours</option><option value={30}>30 jours</option>
          </select>
          {" "}(les mieux notées en premier). Il faut le site web de l&apos;entreprise pour interroger Apollo.
        </p>
        <table className="table">
          <thead><tr><th></th><th>Entreprise</th><th>Site</th><th className="num">Pages</th><th className="num">Pages clés</th><th className="num">Contacts</th><th>HubSpot</th></tr></thead>
          <tbody>
            {!data.companies.length && <tr><td colSpan={7} className="empty">Aucune entreprise identifiée sur la période.</td></tr>}
            {data.companies.map((c) => (
              <tr key={c.id} onClick={() => c.domain && setPicked((p) => toggle(p, c.id))} style={{ cursor: c.domain ? "pointer" : "default" }}>
                <td><input type="checkbox" disabled={!c.domain} checked={picked.has(c.id)} readOnly /></td>
                <td><b>{c.name}</b><div className="muted small">{c.city ?? ""}</div></td>
                <td className="small">{c.domain ?? <a href={`/?c=${encodeURIComponent(c.id)}`} onClick={(e) => e.stopPropagation()}>à renseigner</a>}</td>
                <td className="num">{c.pageviews}</td>
                <td className="num">{c.keyPageviews || "–"}</td>
                <td className="num">{c.contacts || "–"}</td>
                <td className="small">{c.hubspotId ? `oui${c.hsOwner ? ` · ${c.hsOwner}` : ""}` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small" style={{ marginTop: 12 }}>
          Postes recherchés (séparés par des virgules) :<br />
          <input value={titles} onChange={(e) => setTitles(e.target.value)} style={{ width: "100%", padding: 8, marginTop: 4 }} />
        </p>
        <button className="primary" disabled={!picked.size || busy || !data.configured} onClick={search}>
          Chercher les décideurs ({picked.size} entreprise{picked.size > 1 ? "s" : ""}) — gratuit
        </button>
      </section>

      {Object.keys(results).length > 0 && (
        <section className="card">
          <h2>2. Choisir les personnes dont révéler l&apos;e-mail</h2>
          {Object.entries(results).map(([id, r]) => {
            const c = data.companies.find((x) => x.id === id);
            return (
              <div key={id} style={{ marginBottom: 16 }}>
                <h3 style={{ margin: "8px 0" }}>{c?.name ?? id}</h3>
                {r.status === "loading" && <p className="muted small">Recherche…</p>}
                {r.error && <p className="small" style={{ color: "#b42318" }}>{r.error}</p>}
                {r.added !== undefined && <p className="small">✓ {r.added} contact{r.added > 1 ? "s" : ""} ajouté{r.added > 1 ? "s" : ""} à la fiche.</p>}
                {r.status === "done" && !r.people?.length && <p className="muted small">Apollo ne connaît personne à ces postes dans cette entreprise.</p>}
                {r.people?.map((p) => (
                  <label key={p.id} className="check" style={{ display: "flex", gap: 8, padding: "4px 0" }}>
                    <input type="checkbox" disabled={!p.hasEmail} checked={!!chosen[id]?.has(p.id)}
                      onChange={() => setChosen((ch) => ({ ...ch, [id]: toggle(ch[id] ?? new Set(), p.id) }))} />
                    <span><b>{p.name}</b>{p.title && <span className="muted"> · {p.title}</span>}
                      <span className="muted small"> {p.hasEmail ? "· e-mail disponible" : "· pas d'e-mail chez Apollo"}</span></span>
                  </label>
                ))}
                {r.total !== undefined && r.people && r.total > r.people.length && (
                  <p className="muted small">{r.total} personnes au total chez Apollo ; les {r.people.length} premières sont affichées.</p>
                )}
              </div>
            );
          })}
          <button className="primary" disabled={!credits || busy} onClick={reveal}>
            Go : révéler {credits} e-mail{credits > 1 ? "s" : ""} (≈ {credits} crédit{credits > 1 ? "s" : ""} Apollo)
          </button>
          {message && <p className="small" style={{ marginTop: 8 }}>{message}</p>}
        </section>
      )}
    </>
  );
}
