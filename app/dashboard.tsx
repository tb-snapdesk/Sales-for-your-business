"use client";

import { usePoll } from "./use-poll";
import Nav from "./nav";
import Guide from "./guide";
import SnapLead from "./snaplead/snap-lead";
import { useCallback, useEffect, useMemo, useState } from "react";
import { STATUSES, type CompanyRow, type PageviewRow, type Status, type VisitorRow } from "@/lib/types";
import HubSpotPanel from "./hubspot-panel";
import CompanyCrm from "./company-crm";
import EntreprisePanel from "./entreprise-panel";
import { NameIp, Reach } from "./reach";
import Board, { matches, RadarAlso } from "./board";
import QuiAppeler from "./qui-appeler";
import Action from "./action";
import { classify } from "@/lib/stage";
import type { Proof } from "@/lib/proof";

const statusLabel = (s: Status) => STATUSES.find((x) => x.id === s)?.label ?? s;

function timeAgo(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "hier" : `il y a ${d} j`;
}
const fmt = (iso: string) =>
  new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function ScoreBadge({ score }: { score: number }) {
  const level = score >= 60 ? "hot" : score >= 30 ? "warm" : "cold";
  return <span className={`score score-${level}`}>{score}</span>;
}

export default function Dashboard({ hubspotPortalId }: { hubspotPortalId: string }) {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [mode, setMode] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [includeIsp, setIncludeIsp] = useState(false);
  const [filter, setFilter] = useState<Status | "all" | "relances" | "semaine" | "chaudes">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"tableau" | "entreprises" | "visiteurs">("tableau");

  // Lien direct vers une fiche (utilisé par le champ "Radar - Fiche" dans HubSpot)
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("c");
    if (c) setSelected(c);
  }, []);

  const load = useCallback(async () => {
    const res = await fetch(`/api/companies${includeIsp ? "?isp=1" : ""}`, { cache: "no-store" });
    const data = await res.json();
    setCompanies(data.companies);
    setMode(data.mode);
    setLoading(false);
  }, [includeIsp]);

  usePoll(load);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return companies
      .filter((c) =>
        filter === "all" ? true
        : filter === "relances" ? isDueSoon(c.nextFollowUp)
        : filter === "semaine" ? !c.isIsp && new Date(c.lastSeen).getTime() > Date.now() - 7 * 86_400_000
        : filter === "chaudes" ? !c.isIsp && c.score >= 60 && (c.status === "nouveau" || c.status === "a_contacter")
        : c.status === filter)
      .filter((c) => !q || `${c.name} ${c.domain ?? ""} ${c.city ?? ""}`.toLowerCase().includes(q))
      .sort((a, b) => b.score - a.score || b.lastSeen.localeCompare(a.lastSeen));
  }, [companies, filter, query]);

  const counts = useMemo(() => {
    const real = companies.filter((c) => !c.isIsp);
    const week = Date.now() - 7 * 86_400_000;
    return {
      total: real.length,
      week: real.filter((c) => new Date(c.lastSeen).getTime() > week).length,
      hot: real.filter((c) => c.score >= 60 && (c.status === "nouveau" || c.status === "a_contacter")).length,
      searching: real.filter((c) => c.status === "en_recherche").length,
      due: companies.filter((c) => isDueSoon(c.nextFollowUp)).length,
    };
  }, [companies]);

  const onUpdated = (c: CompanyRow) => setCompanies((list) => list.map((x) => (x.id === c.id ? c : x)));

  return (
    <div className="app">
      <Nav demo={mode === "demo"} />
      <Guide />

      <header className="hero" id="visiteurs">
        <h1><span className="hero-n">1</span>Qui visite le site</h1>
        <p className="muted">Les entreprises qui regardent nos bureaux sur snapdesk.co, de la moins à la plus chaude. Appelez les plus chaudes avant les brokers.</p>
      </header>

      <div className="searchbar">
        <span aria-hidden="true">🔍</span>
        <input type="search" placeholder="Rechercher une entreprise, une personne, un e-mail, un espace, une ville…"
          value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      <section className="kpis">
        {([
          ["semaine", counts.week, "Entreprises venues sur le site", "ces 7 derniers jours"],
          ["chaudes", counts.hot, "Chaudes à appeler", "beaucoup de pages vues, personne ne les a encore contactées"],
          ["en_recherche", counts.searching, "En recherche de bureau", "statut posé par un commercial"],
        ] as const).map(([f, n, label, sub]) => (
          <button key={f} className={`kpi kpi-btn ${view === "entreprises" && filter === f ? "on" : ""}`} title="Cliquer pour voir la liste"
            onClick={() => { const off = view === "entreprises" && filter === f; setFilter(off ? "all" : f); setView("entreprises"); }}>
            <span className="kpi-v">{n}</span><span className="kpi-l">{label}</span><span className="kpi-s">{sub}</span>
          </button>
        ))}
        <button className={`kpi kpi-btn ${counts.due ? "kpi-alert" : ""} ${filter === "relances" ? "on" : ""}`}
          onClick={() => { setFilter(filter === "relances" ? "all" : "relances"); setView("entreprises"); }} title="Cliquer pour voir la liste">
          <span className="kpi-v">{counts.due}</span><span className="kpi-l">Relances à faire</span><span className="kpi-s">aujourd&apos;hui ou en retard</span>
        </button>
      </section>

      <div className="views">
        <button className={view === "tableau" ? "on" : ""} onClick={() => setView("tableau")}>Tableau des visiteurs</button>
        <button className={view === "visiteurs" ? "on" : ""} onClick={() => setView("visiteurs")}>Liste détaillée</button>
        <button className={view === "entreprises" ? "on" : ""} onClick={() => setView("entreprises")}>Entreprises</button>
        <span className="views-hint">
          {view === "tableau" ? "Chaque carte est un visiteur. Glissez-la d'une colonne à l'autre pour suivre où vous en êtes."
            : view === "visiteurs" ? "Les mêmes visiteurs en liste, avec tout le détail sur une ligne."
            : "Une ligne par entreprise : statut, commercial, relances."}
        </span>
      </div>

      {view === "tableau" ? (
        <div className="layout">
          <Board selected={selected} onSelect={setSelected} query={query} />
          {selected && (
            <Detail key={selected} id={selected} hubspotPortalId={hubspotPortalId}
              onClose={() => setSelected(null)} onUpdated={onUpdated} />
          )}
        </div>
      ) : view === "visiteurs" ? (
        <div className="layout">
          <Visitors selected={selected} onSelect={setSelected} query={query} />
          {selected && (
            <Detail key={selected} id={selected} hubspotPortalId={hubspotPortalId}
              onClose={() => setSelected(null)} onUpdated={onUpdated} />
          )}
        </div>
      ) : (<>
      <section className="toolbar">
        <div className="tabs" role="tablist">
          <button className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
            Toutes <span className="n">{companies.length}</span>
          </button>
          {(filter === "semaine" || filter === "chaudes" || filter === "relances") && (
            <button className="on">
              {filter === "semaine" ? "Vues ces 7 jours" : filter === "chaudes" ? "Chaudes" : "Relances"} <span className="n">{visible.length}</span>
            </button>
          )}
          {STATUSES.map((s) => (
            <button key={s.id} className={filter === s.id ? "on" : ""} onClick={() => setFilter(s.id)}>
              {s.label} <span className="n">{companies.filter((c) => c.status === s.id).length}</span>
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <label className="check">
            <input type="checkbox" checked={includeIsp} onChange={(e) => setIncludeIsp(e.target.checked)} />
            Afficher FAI / non identifiés
          </label>
        </div>
      </section>

      <div className="layout">
        <table className="table">
          <thead>
            <tr>
              <th>Score</th>
              <th>Entreprise</th>
              <th>Ville</th>
              <th className="num">Visites</th>
              <th className="num">Pages</th>
              <th className="num">Pages clés</th>
              <th>Dernière visite</th>
              <th>Statut</th>
              <th>Relance</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={10} className="empty">Chargement…</td></tr>}
            {!loading && !visible.length && (
              <tr><td colSpan={9} className="empty">Aucune entreprise pour l&apos;instant. Installez le tag sur le site pour commencer.</td></tr>
            )}
            {visible.map((c) => (
              <tr key={c.id} className={selected === c.id ? "sel" : ""} onClick={() => setSelected(c.id)}>
                <td><ScoreBadge score={c.score} /></td>
                <td>
                  <div className="name">
                    {c.name}
                    {c.isIsp && <span className="pill">FAI</span>}
                    {c.hubspotId && <span className="pill pill-hs" title="Liée à HubSpot">HubSpot</span>}
                    {!c.isIsp && c.pageviews === 0 && (
                      <span className="pill pill-lf" title="Vue par Leadfeeder ou Snitcher, mais Snap Lead n'a pas retrouvé la visite (pas de pages enregistrées)">
                        Vue par Leadfeeder / Snitcher seulement
                      </span>
                    )}
                  </div>
                  <div className="muted small">
                    {c.domain ?? c.network ?? ""}
                    {c.contacts > 0 && ` · ${c.contacts} contact${c.contacts > 1 ? "s" : ""}`}
                  </div>
                </td>
                <td>{c.city ?? "–"}</td>
                <td className="num">{c.sessions}</td>
                <td className="num">{c.pageviews}</td>
                <td className="num">{c.keyPageviews || "–"}</td>
                <td title={fmt(c.lastSeen)}>{timeAgo(c.lastSeen)}</td>
                <td><span className={`status status-${c.status}`}>{statusLabel(c.status)}</span></td>
                <td>{c.nextFollowUp ? <FollowUpDate iso={c.nextFollowUp} /> : <span className="muted">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {selected && (
          <Detail
            key={selected}
            id={selected}
            hubspotPortalId={hubspotPortalId}
            onClose={() => setSelected(null)}
            onUpdated={onUpdated}
          />
        )}
      </div>
      </>)}

      <section id="adresses" className="part">
        <SnapLead />
      </section>

      <details className="foot-links">
        <summary>Liens de suivi à coller dans vos e-mails HubSpot et Mailjet</summary>
        <EmailLinks />
      </details>
    </div>
  );
}

function Visitors({ selected, onSelect, query }: { selected: string | null; onSelect: (id: string) => void; query: string }) {
  const [rows, setRows] = useState<VisitorRow[] | null>(null);
  const [onlyKnown, setOnlyKnown] = useState(false);
  const [onlyBack, setOnlyBack] = useState(false);
  const [onlyDesktop, setOnlyDesktop] = useState(false);
  const [lf, setLf] = useState<{ on: boolean; busy: boolean; msg: string }>({ on: false, busy: false, msg: "" });

  const load = useCallback(
    () => fetch("/api/visitors", { cache: "no-store" }).then((r) => r.json()).then((d) => {
      setRows(d.visitors ?? []);
      setLf((x) => ({ ...x, on: !!d.leadfeeder }));
    }),
    [],
  );
  usePoll(load);

  const list = (rows ?? [])
    .filter((v) => !onlyKnown || !v.isIsp)
    .filter((v) => !onlyBack || v.sessions > 1)
    .filter((v) => !onlyDesktop || v.device !== "mobile")
    .filter((v) => matches(v, query.trim()));
  const anon = (rows ?? []).filter((v) => v.isIsp);
  const anonMobile = anon.filter((v) => v.device === "mobile").length;

  return (
    <div>
      <section className="toolbar">
        <p className="muted small">
          Tous les visiteurs du site, connus de HubSpot ou non. Chaque ligne est un navigateur (cookie accepté) ou une adresse IP.
          « Anonyme » : connexion depuis une box ou la 4G, entreprise impossible à déduire de l&apos;adresse IP ; dès qu&apos;il remplit
          un formulaire HubSpot, clique dans un e-mail HubSpot ou Mailjet, ou qu&apos;un collègue est reconnu depuis la même box,
          ses visites passent sous son nom. Vous pouvez aussi nommer une IP à la main.
        </p>
        <div className="toolbar-right">
          <label className="check"><input type="checkbox" checked={onlyKnown} onChange={(e) => setOnlyKnown(e.target.checked)} /> Seulement les identifiés</label>
          <label className="check"><input type="checkbox" checked={onlyBack} onChange={(e) => setOnlyBack(e.target.checked)} /> Revenus plusieurs fois</label>
          <label className="check"><input type="checkbox" checked={onlyDesktop} onChange={(e) => setOnlyDesktop(e.target.checked)} /> Sans les téléphones</label>
          {lf.on && (
            <button className="ghost" disabled={lf.busy} title="Lit les visites Leadfeeder des 7 derniers jours et nomme les anonymes correspondants (fait aussi automatiquement toutes les 30 min)."
              onClick={async () => {
                setLf((x) => ({ ...x, busy: true, msg: "" }));
                const res = await fetch("/api/leadfeeder", { method: "POST" });
                const d = await res.json().catch(() => ({}));
                setLf((x) => ({ ...x, busy: false, msg: res.ok
                  ? `Leadfeeder : ${d.companies?.length ?? 0} entreprise(s), ${d.matchedVisits ?? 0} visite(s) retrouvée(s) ici.`
                  : d.error || "Erreur Leadfeeder" }));
                load();
              }}>
              {lf.busy ? "Synchronisation…" : "Synchroniser Leadfeeder"}
            </button>
          )}
        </div>
      </section>
      {lf.msg && <p className="small" style={{ margin: "0 0 8px" }}>{lf.msg}</p>}
      {anon.length > 0 && (
        <p className="small" style={{ margin: "0 0 10px" }}>
          Anonymes : <b>{anon.length - anonMobile}</b> sur ordinateur ou tablette (identifiables : entreprise derrière la box du bureau),{" "}
          <b>{anonMobile}</b> sur téléphone (en 4G, quasi impossibles à identifier).
        </p>
      )}
      <table className="table">
        <thead>
          <tr>
            <th>Visiteur</th><th>Appareil</th><th>Ville</th><th className="num">Visites</th><th className="num">Pages</th>
            <th className="num">Pages clés</th><th>Comment le joindre</th><th>Arrivé par</th><th>Dernière visite</th><th>IP</th>
          </tr>
        </thead>
        <tbody>
          {rows === null && <tr><td colSpan={9} className="empty">Chargement…</td></tr>}
          {rows !== null && !list.length && <tr><td colSpan={10} className="empty">Aucun visiteur.</td></tr>}
          {list.map((v) => (
            <tr key={v.key} className={selected === v.companyId ? "sel" : ""} onClick={() => onSelect(v.companyId)}>
              <td>
                {v.isIsp ? (
                  <div className="anon">Anonyme</div>
                ) : (
                  <div className="visitor-name">{v.companyName}
                    {v.foundBy === "leadfeeder" && <span className="pill pill-lf">Leadfeeder</span>}
                    {v.foundBy === "snitcher" && <span className="pill pill-sn">Snitcher</span>}
                    {(v.foundBy === "leadfeeder" || v.foundBy === "snitcher") && <RadarAlso v={v} />}
                    {v.foundBy === "radar" && <span className="pill pill-radar">Snap Lead</span>}
                  </div>
                )}
                {v.ipHint?.person && !v.isIsp && (
                  <div className="small">probablement <b>{v.ipHint.person}</b> <span className="muted">({v.ipHint.source})</span></div>
                )}
                <div className="muted small">
                  {v.isIsp ? `via ${v.companyName}` : [v.headcount, v.domain].filter(Boolean).join(" · ") || "entreprise identifiée"}
                  {!v.isIsp && v.status !== "nouveau" && <> · {statusLabel(v.status)}</>}
                  {!v.cookie && " · sans cookie"}
                </div>
              </td>
              <td className="small" style={{ whiteSpace: "nowrap" }}>
                {v.device === "mobile" ? "📱 Mobile" : v.device === "tablette" ? "📱 Tablette" : v.device === "ordinateur" ? "💻 Ordinateur" : <span className="muted">–</span>}
              </td>
              <td>{v.city ?? "–"}</td>
              <td className="num">{v.sessions}</td>
              <td className="num">{v.pageviews}</td>
              <td className="num">{v.keyPageviews || "–"}</td>
              <td className="small reach" onClick={(e) => (e.target as HTMLElement).closest("a, button, form") && e.stopPropagation()}><Reach v={v} onNamed={load} /></td>
              <td className="small">{v.source ?? <span className="muted">direct</span>}</td>
              <td title={fmt(v.lastSeen)}>{timeAgo(v.lastSeen)}<div className="muted small">{v.lastPath}</div></td>
              <td className="small muted">{v.ip ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Detail({
  id, hubspotPortalId, onClose, onUpdated,
}: { id: string; hubspotPortalId: string; onClose: () => void; onUpdated: (c: CompanyRow) => void }) {
  const [company, setCompany] = useState<CompanyRow | null>(null);
  const [proof, setProof] = useState<{ proof: Proof; why: string } | null>(null);
  const [pageviews, setPageviews] = useState<PageviewRow[]>([]);
  const [draft, setDraft] = useState({ owner: "", notes: "", domain: "" });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [hsVersion, setHsVersion] = useState(0);
  const [crmVersion, setCrmVersion] = useState(0);

  useEffect(() => {
    fetch(`/api/companies/${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((d) => {
        setCompany(d.company);
        setProof(d.proof ? { proof: d.proof, why: d.why } : null);
        setPageviews(d.pageviews);
        setDraft({ owner: d.company.owner, notes: d.company.notes, domain: d.company.domain ?? "" });
      });
  }, [id]);

  // Après un ajout de contact / relance : met à jour la ligne de la liste (compteurs, prochaine relance)
  const refreshCompany = async () => {
    const d = await fetch(`/api/companies/${encodeURIComponent(id)}`).then((r) => r.json());
    if (d.company) {
      setCompany(d.company);
      onUpdated(d.company);
    }
  };

  const reload = async () => {
    const d = await fetch(`/api/companies/${encodeURIComponent(id)}`).then((r) => r.json());
    setCompany(d.company);
    onUpdated(d.company);
    setHsVersion((v) => v + 1);
  };

  const save = async (patch: Record<string, unknown>) => {
    setSaving(true);
    const res = await fetch(`/api/companies/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    setSaving(false);
    if (d.company) {
      setCompany(d.company);
      onUpdated(d.company);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    }
  };

  if (!company) return <aside className="detail"><p className="muted">Chargement…</p></aside>;

  const lookup = company.domain || company.name;
  const sessions = groupBySession(pageviews);
  const why = classify({
    companyName: company.name, sessions: company.sessions, isIsp: company.isIsp, known: false, status: company.status, device: null, manual: null,
    visits: [...pageviews].reverse().map((p) => ({ companyId: id, visitorId: p.visitorId, sessionId: null, ip: p.ip ?? null, path: p.path, url: p.url,
      referrer: p.referrer, utmSource: p.utmSource, utmCampaign: p.utmCampaign, ts: p.ts })),
  }).signals.filter((x) => !/Sur téléphone|Déjà contacté|pages vues|^Revenu/.test(x)).slice(0, 3);
  const lastIp = pageviews.find((p) => p.ip)?.ip ?? null;

  return (
    <aside className="detail">
      <div className="detail-head">
        <div>
          <h2>{company.isIsp ? "Visiteur anonyme" : company.name}</h2>
          <p className="muted small">
            {company.isIsp
              ? `via ${company.name}${company.city ? ` · ${company.city}` : ""}`
              : [company.headcount, company.city].filter(Boolean).join(" · ") || company.domain || ""}
            {!company.isIsp && company.hubspotId && <span className="pill pill-hs">HubSpot{company.hsOwner ? ` · ${company.hsOwner}` : ""}</span>}
          </p>
        </div>
        <button className="close" onClick={onClose} aria-label="Fermer">×</button>
      </div>

      {proof && (
        <p className={`proof-box proof-${proof.proof}`}>
          <b>{proof.proof === "certain" ? "✓ Entreprise confirmée" : proof.proof === "a_verifier" ? "⚠ Entreprise à vérifier" : "? Entreprise probable, non confirmée"}</b><br />
          {proof.why}
        </p>
      )}

      <section className="blk">
        <h3>Pourquoi maintenant</h3>
        <p className="why-line">{whyLine(company, pageviews)}</p>
        {why.length > 0 && <ul className="chips">{why.map((w) => <li key={w} className="chip">{w}</li>)}</ul>}
      </section>

      {company.isIsp ? (
        <section className="blk">
          <h3>Qui appeler</h3>
          <p className="small">On ne sait pas qui c&apos;est : la visite vient d&apos;une box internet ou d&apos;un téléphone, qui ne donne pas le nom de l&apos;entreprise.</p>
          {lastIp && <NameIp ip={lastIp} onNamed={reload} />}
        </section>
      ) : (
        <QuiAppeler key={crmVersion} companyId={id} companyName={company.name} domain={company.domain} confirmed={proof?.proof === "certain"}
          onChanged={() => { setCrmVersion((v) => v + 1); refreshCompany(); }} />
      )}

      <Action companyId={id} status={company.status} onDone={() => { setCrmVersion((v) => v + 1); refreshCompany(); }} />

      <details className="more">
        <summary>Tout le détail : fiche, HubSpot, contacts, parcours sur le site</summary>

      <div className="stats">
        <div><ScoreBadge score={company.score} /><span>score</span></div>
        <div><b>{company.sessions}</b><span>visites</span></div>
        <div><b>{company.pageviews}</b><span>pages</span></div>
        <div><b>{fmt(company.firstSeen).split(" ").slice(0, 2).join(" ")}</b><span>1re visite</span></div>
      </div>

      <label className="field">
        <span>Statut</span>
        <select value={company.status} onChange={(e) => save({ status: e.target.value })}>
          {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <div className="row2">
        <label className="field">
          <span>Commercial</span>
          <input value={draft.owner} onChange={(e) => setDraft({ ...draft, owner: e.target.value })} placeholder="Qui s'en occupe ?" />
        </label>
        <label className="field">
          <span>Site web</span>
          <input value={draft.domain} onChange={(e) => setDraft({ ...draft, domain: e.target.value })} placeholder="exemple.fr" />
        </label>
      </div>
      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
          placeholder="Nombre de postes, échéance, interlocuteur…" />
      </label>
      <div className="actions">
        <button className="primary" disabled={saving} onClick={() => save(draft)}>
          {saving ? "Enregistrement…" : saved ? "Enregistré ✓" : "Enregistrer"}
        </button>
      </div>

      <CompanyCrm companyId={id} version={crmVersion} onChanged={refreshCompany} />

      <EntreprisePanel companyId={id} isIsp={company.isIsp} onAdded={() => { setCrmVersion((v) => v + 1); refreshCompany(); }} />

      <HubSpotPanel key={hsVersion} companyId={id} onChanged={reload}
        onImported={() => { setCrmVersion((v) => v + 1); refreshCompany(); }} />

      <h3>Trouver d&apos;autres contacts</h3>
      <div className="links">
        {hubspotPortalId && !company.hubspotId && (
          <a target="_blank" rel="noreferrer"
            href={`https://app.hubspot.com/contacts/${hubspotPortalId}/objects/0-2/views/all/list?query=${encodeURIComponent(lookup)}`}>
            Rechercher dans HubSpot
          </a>
        )}
        <a target="_blank" rel="noreferrer" href={`https://www.pappers.fr/recherche?q=${encodeURIComponent(company.name)}`}>Pappers</a>
        <a target="_blank" rel="noreferrer"
          href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(company.name + " office manager OR DAF OR RH")}`}>
          LinkedIn (décideurs)
        </a>
        {company.domain && <a target="_blank" rel="noreferrer" href={`https://${company.domain}`}>Site web</a>}
      </div>

      <h3>Parcours sur le site</h3>
      <div className="timeline">
        {sessions.map((s, i) => (
          <div key={i} className="session">
            <div className="session-head">{fmt(s[s.length - 1].ts)} · {s.length} page{s.length > 1 ? "s" : ""}
              {s[s.length - 1].referrer && <span className="muted"> · depuis {hostOf(s[s.length - 1].referrer)}</span>}
              {s[0].utmCampaign && <span className="pill">{s[0].utmCampaign}</span>}
              {[...new Set(s.map((p) => p.ip).filter(Boolean))].map((ip) => (
                <span key={ip} className="ip" title="Adresse IP du visiteur (effacée au bout de 30 jours)">IP {ip}</span>
              ))}
            </div>
            <ol>
              {[...s].reverse().map((p) => (
                <li key={p.id}>
                  <span className="path">{p.path}</span>
                  <span className="muted small"> {p.title}</span>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
      </details>
    </aside>
  );
}

/** « 3 visites, 12 pages · dernière il y a 2 h · arrivé par Google » */
function whyLine(c: CompanyRow, pvs: PageviewRow[]): string {
  const parts = [`${c.sessions} visite${c.sessions > 1 ? "s" : ""}, ${c.pageviews} page${c.pageviews > 1 ? "s" : ""}`, `dernière ${timeAgo(c.lastSeen)}`];
  const first = [...pvs].reverse().find((p) => p.utmCampaign || p.utmSource || (p.referrer && hostOf(p.referrer) !== hostOf(p.url)));
  if (first) parts.push(`arrivé par ${first.utmCampaign || first.utmSource || hostOf(first.referrer)}`);
  return parts.join(" · ");
}

function hostOf(u: string) {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; }
}

/** Regroupe les pages vues par visite (même session, ou à moins de 30 min d'écart). */
function groupBySession(pvs: PageviewRow[]): PageviewRow[][] {
  const groups: PageviewRow[][] = [];
  for (const p of pvs) {
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    if (prev && Math.abs(new Date(prev.ts).getTime() - new Date(p.ts).getTime()) < 30 * 60000) g.push(p);
    else groups.push([p]);
  }
  return groups;
}

function endOfToday(): number {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

/** Relance prévue aujourd'hui ou en retard. */
function isDueSoon(iso: string | null): boolean {
  return !!iso && new Date(iso).getTime() <= endOfToday();
}

function FollowUpDate({ iso }: { iso: string }) {
  const t = new Date(iso);
  const today = new Date();
  const label = t.toDateString() === today.toDateString()
    ? "aujourd'hui"
    : t.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  const cls = t.toDateString() === today.toDateString() ? "due due-today" : t < today ? "due due-late" : "due";
  return <span className={cls} title={t.toLocaleString("fr-FR")}>{label}</span>;
}

/** Encart sous la recherche : les deux débuts de lien à coller devant un lien de présentation, dans un e-mail. */
function EmailLinks() {
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const rows = [
    { id: "hs", label: "E-mail envoyé depuis HubSpot", link: `${origin}/r?rk={{contact.hs_object_id}}&to=` },
    { id: "mj", label: "E-mail envoyé depuis Mailjet", link: `${origin}/r?em=[[EMAIL_TO]]&to=` },
  ];
  const copy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(""), 1500);
  };
  return (
    <section className="maillinks">
      <div className="maillinks-head">
        <b>Liens pour vos e-mails</b>
        <span className="muted small"> · à coller juste devant le lien de la présentation, sur le bouton de l&apos;e-mail. <a href="/liens">Mode d&apos;emploi</a></span>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="maillinks-row">
          <span className="maillinks-label">{r.label}</span>
          <code>{r.link}</code>
          <button className="small-btn" onClick={() => copy(r.id, r.link)}>{copied === r.id ? "Copié ✓" : "Copier"}</button>
        </div>
      ))}
    </section>
  );
}
