"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Lead, LeadPackage, ToFind } from "@/lib/snaplead";

type Data = {
  leads: Lead[]; toFind: ToFind[]; packages: LeadPackage[];
  confirmedCompanies: number; inHubspot: number; unsureSite: number; apollo: boolean; hubspot: boolean; titles: string[];
  error?: string;
};
type Candidate = { id: string; name: string; title: string | null; hasEmail: boolean };
type Search = { status: "loading" | "done" | "error"; people?: Candidate[]; error?: string; added?: number };

const date = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });

/** CSV lisible par Excel, lemlist, La Growth Machine, Brevo… (séparateur « ; », accents conservés). */
function downloadCsv(pkg: LeadPackage) {
  const q = (v: string | null) => `"${(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["email", "prenom", "nom", "poste", "entreprise", "site"].join(";")];
  for (const l of pkg.leads) {
    const [first, ...rest] = l.name.includes("@") ? [""] : l.name.trim().split(/\s+/);
    lines.push([l.email, first ?? "", rest.join(" "), l.jobtitle, l.companyName, l.domain ?? ""].map(q).join(";"));
  }
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `snaplead-${pkg.name.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function SnapLead() {
  const [data, setData] = useState<Data | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [showPackaged, setShowPackaged] = useState(false);
  const [searches, setSearches] = useState<Record<string, Search>>({});
  const [chosen, setChosen] = useState<Record<string, Set<string>>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => fetch("/api/snaplead").then((r) => r.json()).then(setData), []);
  useEffect(() => { load(); }, [load]);

  const ready = useMemo(() => (data?.leads ?? []).filter((l) => !l.packageName), [data]);
  const shown = useMemo(() => (data?.leads ?? []).filter((l) => showPackaged || !l.packageName), [data, showPackaged]);
  const selectable = ready.filter((l) => l.hubspotChecked);
  const credits = Object.values(chosen).reduce((n, s) => n + s.size, 0);

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };

  const makePackage = async () => {
    const name = prompt("Nom du package (ex. « DRH tech – janvier ») :", `Package du ${new Date().toLocaleDateString("fr-FR")}`);
    if (name === null) return;
    setBusy(true);
    const res = await fetch("/api/snaplead", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, emails: [...picked] }),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) { setMsg(d.error || "Erreur"); return; }
    setPicked(new Set());
    setMsg(`Package « ${d.name} » créé : ${d.leads.length} adresse${d.leads.length > 1 ? "s" : ""}. Le fichier se télécharge.`);
    downloadCsv(d);
    load();
  };

  const search = async (ids: string[]) => {
    for (const id of ids) {
      setSearches((s) => ({ ...s, [id]: { status: "loading" } }));
      const res = await fetch("/api/apollo/search", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId: id, titles: data!.titles }),
      });
      const d = await res.json().catch(() => ({}));
      setSearches((s) => ({ ...s, [id]: res.ok ? { status: "done", people: d.people } : { status: "error", error: d.error || "Erreur Apollo" } }));
    }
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
      setSearches((s) => ({ ...s, [companyId]: { ...s[companyId], added: d.added?.length ?? 0, error: res.ok ? undefined : d.error } }));
    }
    setChosen({});
    setBusy(false);
    setMsg(`${total} adresse${total > 1 ? "s" : ""} trouvée${total > 1 ? "s" : ""} avec Apollo. Elles apparaissent en haut une fois vérifiées dans HubSpot.`);
    load();
  };

  if (!data) return <p className="muted">Chargement…</p>;
  if (data.error) return <p className="sl-err">Erreur : {data.error}</p>;

  return (
    <>
      <header className="sl-hero">
        <div>
          <h1>Snap<span>Lead</span></h1>
          <p>
            Les adresses e-mail des entreprises <b>confirmées</b> qui ont visité snapdesk.co et que l&apos;on n&apos;a <b>pas dans HubSpot</b>.
            Cochez, créez un package, importez le fichier dans votre outil de séquence.
          </p>
        </div>
        <div className="sl-stats">
          <div className="sl-stat"><b>{ready.length}</b><span>adresses prêtes</span></div>
          <div className="sl-stat"><b>{data.toFind.length}</b><span>entreprises à compléter</span></div>
          <div className="sl-stat"><b>{data.packages.length}</b><span>packages créés</span></div>
        </div>
      </header>

      {msg && <p className="pill pill-warn" style={{ display: "inline-block", margin: "0 0 14px" }}>{msg}</p>}

      <section className="sl-card">
        <h2><span className="sl-num">1</span>Adresses prêtes pour une séquence</h2>
        <p className="muted small">
          Règle : entreprise confirmée (preuve directe de sa visite), e-mail professionnel au nom de domaine de l&apos;entreprise,
          absent de HubSpot. {data.inHubspot} adresse{data.inHubspot > 1 ? "s" : ""} ou entreprise{data.inHubspot > 1 ? "s" : ""} déjà dans HubSpot {data.inHubspot > 1 ? "sont écartées" : "est écartée"}.
        </p>
        <table className="sl-table">
          <thead><tr>
            <th><input type="checkbox" aria-label="Tout cocher" checked={!!selectable.length && selectable.every((l) => picked.has(l.email))}
              onChange={(e) => setPicked(e.target.checked ? new Set(selectable.map((l) => l.email)) : new Set())} /></th>
            <th>Personne</th><th>E-mail</th><th>Entreprise</th><th>Dernière visite</th><th>Origine</th>
          </tr></thead>
          <tbody>
            {!shown.length && <tr><td colSpan={6} className="empty">Aucune adresse pour l&apos;instant. Complétez les entreprises ci-dessous avec Apollo.</td></tr>}
            {shown.map((l) => (
              <tr key={l.email} className={l.packageName ? "done" : ""}>
                <td><input type="checkbox" disabled={!!l.packageName || !l.hubspotChecked} checked={picked.has(l.email)}
                  onChange={() => setPicked((p) => toggle(p, l.email))} /></td>
                <td><b>{l.name.includes("@") ? "Nom inconnu" : l.name}</b><div className="muted small">{l.jobtitle || "poste inconnu"}</div></td>
                <td className="small">{l.email}</td>
                <td><a href={`/?c=${encodeURIComponent(l.companyId)}`}>{l.companyName}</a><div className="muted small">{l.pageviews} page{l.pageviews > 1 ? "s" : ""} vue{l.pageviews > 1 ? "s" : ""}</div></td>
                <td className="small">{date(l.lastSeen)}</td>
                <td>
                  {l.packageName ? <span className="sl-tag grey">Dans « {l.packageName} »</span>
                    : !l.hubspotChecked ? <span className="sl-tag grey" title="On n'a pas encore pu vérifier dans HubSpot : rechargez la page dans un instant">HubSpot à vérifier</span>
                    : <span className="sl-tag">{l.origin}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="sl-bar">
          <button className="primary" disabled={!picked.size || busy} onClick={makePackage}>
            Créer un package avec {picked.size} adresse{picked.size > 1 ? "s" : ""}
          </button>
          <label className="check small"><input type="checkbox" checked={showPackaged} onChange={(e) => setShowPackaged(e.target.checked)} />Afficher aussi les adresses déjà mises en package</label>
        </div>
      </section>

      <section className="sl-card">
        <h2><span className="sl-num">2</span>Packages</h2>
        <p className="muted small">Un fichier CSV par package (e-mail, prénom, nom, poste, entreprise, site), à importer dans votre outil de séquence.</p>
        {!data.packages.length ? <p className="muted small">Aucun package pour l&apos;instant.</p> : (
          <div className="sl-pkgs">
            {data.packages.map((p) => (
              <div key={p.id} className="sl-pkg">
                <b>{p.name}</b>
                <p className="muted">{p.leads.length} adresse{p.leads.length > 1 ? "s" : ""} · créé le {date(p.createdAt)}</p>
                <button className="sl-ghost" onClick={() => downloadCsv(p)}>Télécharger le CSV</button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="sl-card">
        <h2><span className="sl-num">3</span>Trouver le DRH, le fondateur ou le CEO avec Apollo</h2>
        <p className="muted small">
          Entreprises confirmées, hors HubSpot, dont on connaît le site mais pas encore d&apos;e-mail. La recherche est gratuite ;
          seuls les e-mails que vous choisissez de révéler consomment des crédits Apollo. Une adresse n&apos;est gardée que si elle
          est au nom de domaine de l&apos;entreprise.
          {data.unsureSite > 0 && <> {data.unsureSite} entreprise{data.unsureSite > 1 ? "s" : ""} écartée{data.unsureSite > 1 ? "s" : ""} : site qui ne correspond pas à son nom (corrigez-le sur la fiche pour la faire apparaître).</>}
        </p>
        {!data.apollo && <p className="sl-err">Apollo n&apos;est pas branché (variable APOLLO_API_KEY dans Vercel).</p>}
        <div className="sl-find">
          {!data.toFind.length && <p className="empty">Toutes les entreprises confirmées ont déjà une adresse.</p>}
          {data.toFind.map((c) => {
            const s = searches[c.companyId];
            return (
              <div key={c.companyId} className="sl-find-row">
                <div className="sl-find-head">
                  <div><b>{c.companyName}</b><div className="muted small">{c.domain} · {c.pageviews} page{c.pageviews > 1 ? "s" : ""} vue{c.pageviews > 1 ? "s" : ""} · dernière visite le {date(c.lastSeen)}</div></div>
                  <button className="sl-ghost" disabled={!data.apollo || s?.status === "loading"} onClick={() => search([c.companyId])}>
                    {s?.status === "loading" ? "Recherche…" : s ? "Relancer" : "Chercher (gratuit)"}
                  </button>
                </div>
                {s && (
                  <div className="sl-people">
                    {s.error && <span className="sl-err">{s.error}</span>}
                    {s.added !== undefined && <span className="small">✓ {s.added} adresse{s.added > 1 ? "s" : ""} ajoutée{s.added > 1 ? "s" : ""}.</span>}
                    {s.status === "done" && !s.people?.length && <span className="muted small">Apollo ne connaît ni DRH, ni fondateur, ni CEO dans cette entreprise.</span>}
                    {s.people?.map((p) => (
                      <label key={p.id}>
                        <input type="checkbox" disabled={!p.hasEmail} checked={!!chosen[c.companyId]?.has(p.id)}
                          onChange={() => setChosen((ch) => ({ ...ch, [c.companyId]: toggle(ch[c.companyId] ?? new Set(), p.id) }))} />
                        <b>{p.name}</b>{p.title && <span className="muted">· {p.title}</span>}
                        {!p.hasEmail && <span className="muted small">· pas d&apos;e-mail chez Apollo</span>}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="sl-bar">
          <button className="sl-ghost" disabled={!data.apollo || busy || !data.toFind.length}
            onClick={() => search(data.toFind.filter((c) => !searches[c.companyId]).map((c) => c.companyId))}>
            Chercher pour toutes (gratuit)
          </button>
          <button className="primary" disabled={!credits || busy} onClick={reveal}>
            Révéler {credits} e-mail{credits > 1 ? "s" : ""} (≈ {credits} crédit{credits > 1 ? "s" : ""} Apollo)
          </button>
        </div>
      </section>
    </>
  );
}
