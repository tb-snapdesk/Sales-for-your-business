"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Lead, LeadPackage, ToFind } from "@/lib/snaplead";

type Data = {
  leads: Lead[]; toFind: ToFind[]; packages: LeadPackage[];
  confirmedCompanies: number; inHubspot: number; unsureSite: number; hubspot: boolean;
  error?: string;
};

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

/** Liste des entreprises à compléter (nom, site), importable dans Apollo. */
function downloadCompanies(list: ToFind[]) {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = ["entreprise;site", ...list.map((c) => [c.companyName, c.domain].map(q).join(";"))];
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "snaplead-entreprises-a-completer.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function SnapLead() {
  const [data, setData] = useState<Data | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [showPackaged, setShowPackaged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => fetch("/api/snaplead").then((r) => r.json()).then(setData), []);
  useEffect(() => { load(); }, [load]);

  const ready = useMemo(() => (data?.leads ?? []).filter((l) => !l.packageName), [data]);
  const shown = useMemo(() => (data?.leads ?? []).filter((l) => showPackaged || !l.packageName), [data, showPackaged]);
  const selectable = ready.filter((l) => l.hubspotChecked);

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

  if (!data) return <p className="muted">Chargement…</p>;
  if (data.error) return <p className="sl-err">Erreur : {data.error}</p>;

  return (
    <>
      <header className="hero">
        <h1><span className="hero-n">2</span>À qui écrire</h1>
        <p className="muted">
          Les personnes à contacter dans les entreprises dont on est sûr qu&apos;elles ont visité le site, et qui ne sont pas dans HubSpot.
          Cochez-les, créez un package, importez le fichier dans votre outil de séquence.
        </p>
        <div className="sl-stats">
          <div className="sl-stat"><b>{ready.length}</b><span>personnes à qui écrire</span></div>
          <div className="sl-stat"><b>{data.toFind.length}</b><span>entreprises sans contact</span></div>
          <div className="sl-stat"><b>{data.packages.length}</b><span>packages créés</span></div>
        </div>
      </header>

      {msg && <p className="pill pill-warn" style={{ display: "inline-block", margin: "0 0 14px" }}>{msg}</p>}

      <section className="sl-card">
        <h2><span className="sl-num">A</span>Personnes à qui écrire</h2>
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
            {!shown.length && <tr><td colSpan={6} className="empty">Aucune adresse pour l&apos;instant. Complétez les entreprises listées plus bas.</td></tr>}
            {shown.map((l) => (
              <tr key={l.email} className={l.packageName ? "done" : ""}>
                <td><input type="checkbox" disabled={!!l.packageName || !l.hubspotChecked} checked={picked.has(l.email)}
                  onChange={() => setPicked((p) => toggle(p, l.email))} /></td>
                <td><b>{l.name.includes("@") ? "Nom inconnu" : l.name}</b><div className="muted small">{l.jobtitle || "poste inconnu"}</div></td>
                <td className="small">{l.email}</td>
                <td><a href={`/?c=${encodeURIComponent(l.companyId)}#visiteurs`}>{l.companyName}</a><div className="muted small">{l.pageviews} page{l.pageviews > 1 ? "s" : ""} vue{l.pageviews > 1 ? "s" : ""}</div></td>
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
        <h2><span className="sl-num">B</span>Packages</h2>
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
        <h2><span className="sl-num">C</span>Entreprises sûres, mais sans contact</h2>
        <p className="muted small">
          Entreprises confirmées, hors HubSpot, dont le site est sûr mais dont on n&apos;a pas encore d&apos;e-mail : à chercher dans Apollo
          (DRH, fondateur, CEO). Les contacts ajoutés sur leur fiche de Snap Lead, au nom de domaine de l&apos;entreprise, remontent ici automatiquement.
          {data.unsureSite > 0 && <> {data.unsureSite} entreprise{data.unsureSite > 1 ? "s" : ""} écartée{data.unsureSite > 1 ? "s" : ""} : site qui ne correspond pas à son nom (corrigez-le sur la fiche pour la faire apparaître).</>}
        </p>
        <div className="sl-find">
          {!data.toFind.length && <p className="empty">Toutes les entreprises confirmées ont déjà une adresse.</p>}
          {data.toFind.map((c) => (
            <div key={c.companyId} className="sl-find-row">
              <div className="sl-find-head">
                <div><b>{c.companyName}</b><div className="muted small">{c.pageviews} page{c.pageviews > 1 ? "s" : ""} vue{c.pageviews > 1 ? "s" : ""} · dernière visite le {date(c.lastSeen)}</div></div>
                <a href={`https://${c.domain}`} target="_blank" rel="noreferrer" className="small">{c.domain}</a>
              </div>
            </div>
          ))}
        </div>
        <div className="sl-bar">
          <button className="sl-ghost" disabled={!data.toFind.length} onClick={() => downloadCompanies(data.toFind)}>
            Exporter la liste pour Apollo (CSV)
          </button>
        </div>
      </section>
    </>
  );
}
