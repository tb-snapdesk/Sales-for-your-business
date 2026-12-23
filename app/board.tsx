"use client";

import { usePoll } from "./use-poll";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HIDDEN_STAGES, STAGES, type Stage, type VisitorRow } from "@/lib/types";
import { NameIp } from "./reach";
import { PROOF_LABEL } from "@/lib/proof";

function timeAgo(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "à l'instant";
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "hier" : `il y a ${d} j`;
}

const PER_COLUMN = 40;
const deviceIcon = (d: VisitorRow["device"]) => (d === "mobile" ? "📱" : d === "tablette" ? "📱" : d === "ordinateur" ? "💻" : "");

/**
 * Tableau des visiteurs, colonne par niveau d'intérêt. Les cartes se rangent toutes seules ;
 * on peut les glisser dans une autre colonne (mémorisé dans Snap Lead, jamais dans HubSpot).
 * Les visiteurs venus d'une campagne de notoriété sans autre signe d'intérêt sont rangés à part.
 */
export default function Board({ selected, onSelect, query }: { selected: string | null; onSelect: (companyId: string) => void; query: string }) {
  const [rows, setRows] = useState<VisitorRow[] | null>(null);
  const [tab, setTab] = useState<"board" | "anonymes" | Stage>("board");
  const [hideMobile, setHideMobile] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [lf, setLf] = useState<{ on: boolean; busy: boolean; msg: string }>({ on: false, busy: false, msg: "" });
  const [sn, setSn] = useState<{ on: boolean; busy: boolean; msg: string }>({ on: false, busy: false, msg: "" });
  const [traffic, setTraffic] = useState<{ visitors: number; pageviews: number; hidden: number; minPages: number } | null>(null);

  const load = useCallback(
    () => fetch("/api/visitors", { cache: "no-store" }).then((r) => r.json()).then((d) => {
      setRows(d.visitors ?? []);
      setTraffic(d.traffic ?? null);
      setLf((x) => ({ ...x, on: !!d.leadfeeder }));
      setSn((x) => ({ ...x, on: !!d.snitcher }));
    }),
    [],
  );
  usePoll(load);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? [])
      .filter((v) => !hideMobile || v.device !== "mobile")
      .filter((v) => matches(v, q));
  }, [rows, hideMobile, query]);

  // Tableau : seulement les entreprises identifiées. Les anonymes (box, mobile) ont leur onglet.
  const isBoard = (s: Stage) => STAGES.some((x) => x.id === s);
  const byStage = useMemo(() => {
    const m = new Map<Stage, VisitorRow[]>();
    for (const v of filtered) {
      if (v.isIsp && isBoard(v.stage) && v.stage !== "ultra") continue;
      (m.get(v.stage) ?? m.set(v.stage, []).get(v.stage)!).push(v);
    }
    return m;
  }, [filtered]);
  const anon = useMemo(
    () => filtered.filter((v) => v.isIsp && isBoard(v.stage) && v.stage !== "ultra")
      .sort((a, b) => Number(a.device === "mobile") - Number(b.device === "mobile") || b.lastSeen.localeCompare(a.lastSeen)),
    [filtered],
  );

  const move = async (key: string, stage: Stage | null) => {
    const v = rows?.find((x) => x.key === key);
    if (!v || (stage && v.stage === stage)) return;
    // Affichage immédiat, puis enregistrement
    setRows((list) => (list ?? []).map((x) => (x.key === key ? { ...x, stage: stage ?? x.stage, stageManual: !!stage } : x)));
    const res = await fetch("/api/visitors/stage", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ key, stage, companyId: v.companyId }),
    });
    if (!res.ok) alert((await res.json().catch(() => ({}))).error || "Déplacement refusé");
    load();
  };

  const dropProps = (stage: Stage) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(stage); },
    onDragLeave: () => setOver((o) => (o === stage ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const key = e.dataTransfer.getData("text/plain") || dragKey;
      setOver(null);
      setDragKey(null);
      if (key) move(key, stage);
    },
  });

  const card = (v: VisitorRow) => (
    <VisitorCard key={v.key} v={v} selected={selected === v.companyId} onOpen={() => onSelect(v.companyId)} onNamed={load}
      onReset={v.stageManual ? () => move(v.key, null) : undefined}
      onMove={(stage) => move(v.key, stage)}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", v.key); e.dataTransfer.effectAllowed = "move"; setDragKey(v.key); }}
      onDragEnd={() => { setDragKey(null); setOver(null); }} dragging={dragKey === v.key} />
  );

  const hiddenCount = (id: Stage) => byStage.get(id)?.length ?? 0;

  return (
    <div className="board-wrap">
      <section className="toolbar">
        <div className="tabs">
          <button className={tab === "board" ? "on" : ""} onClick={() => setTab("board")}>
            Entreprises <span className="n">{STAGES.reduce((n, s) => n + (byStage.get(s.id)?.length ?? 0), 0)}</span>
          </button>
          <button className={tab === "anonymes" ? "on" : ""} onClick={() => setTab("anonymes")}
            title="Visiteurs venus d'une box internet ou d'un téléphone : on ne sait pas de quelle entreprise ils viennent.">
            Anonymes <span className="n">{anon.length}</span>
          </button>
          {HIDDEN_STAGES.map((s) => (
            <button key={s.id} className={`${tab === s.id ? "on" : ""} ${over === s.id ? "drop-on" : ""}`}
              onClick={() => setTab(s.id)} {...dropProps(s.id)}
              title={s.id === "notoriete"
                ? "Venus d'une campagne de notoriété (vidéo) sans autre signe d'intérêt. Ils remontent dans le tableau dès qu'ils reviennent ou regardent un espace."
                : s.id === "supprime"
                  ? "Cartes supprimées du tableau. Les visites restent enregistrées ; une carte peut être restaurée depuis son menu « … »."
                  : "Cartes rangées à la main (pas intéressés, hors cible…). Glissez une carte ici pour l'archiver."}>
              {s.label} <span className="n">{hiddenCount(s.id)}</span>
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          {tab === "anonymes" && <label className="check"><input type="checkbox" checked={hideMobile} onChange={(e) => setHideMobile(e.target.checked)} /> Sans les téléphones</label>}
          {lf.on && (
            <button className="ghost" disabled={lf.busy}
              title="Lit les visites Leadfeeder des 7 derniers jours et nomme les anonymes correspondants (fait aussi automatiquement toutes les 30 min)."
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
          {sn.on && (
            <button className="ghost" disabled={sn.busy}
              title="Lit les visites Snitcher et nomme les anonymes correspondants (fait aussi automatiquement toutes les 30 min)."
              onClick={async () => {
                setSn((x) => ({ ...x, busy: true, msg: "" }));
                const res = await fetch("/api/snitcher", { method: "POST" });
                const d = await res.json().catch(() => ({}));
                setSn((x) => ({ ...x, busy: false, msg: res.ok
                  ? `Snitcher : ${d.companies?.length ?? 0} entreprise(s), ${d.matchedVisits ?? 0} visite(s) retrouvée(s) ici.${d.complete === false ? " La suite au prochain passage." : ""}`
                  : d.error || "Erreur Snitcher" }));
                load();
              }}>
              {sn.busy ? "Synchronisation…" : "Synchroniser Snitcher"}
            </button>
          )}
        </div>
      </section>
      {lf.msg && <p className="small" style={{ margin: "0 0 8px" }}>{lf.msg}</p>}
      {sn.msg && <p className="small" style={{ margin: "0 0 8px" }}>{sn.msg}</p>}
      {traffic && (
        <p className="muted small" style={{ margin: "0 0 8px" }}>
          90 derniers jours : <b>{traffic.visitors}</b> visiteurs, <b>{traffic.pageviews}</b> pages vues.{" "}
          {traffic.hidden > 0 && <>Dont <b>{traffic.hidden}</b> anonymes de moins de {traffic.minPages} pages, comptés ici mais sans fiche.</>}
        </p>
      )}
      {rows === null && <p className="muted">Chargement…</p>}

      {rows !== null && tab === "board" && (
        <div className="board">
          {STAGES.map((s) => {
            const list = byStage.get(s.id) ?? [];
            return (
              <section key={s.id} className={`col col-${s.id} ${over === s.id ? "drop-on" : ""}`} {...dropProps(s.id)}>
                <header className="col-head">
                  <span className="col-title">{s.label}</span>
                  <span className="col-n">{list.length}</span>
                </header>
                <p className="col-hint">{s.hint}</p>
                <div className="col-cards">
                  {list.slice(0, PER_COLUMN).map(card)}
                  {list.length > PER_COLUMN && <p className="muted small">+ {list.length - PER_COLUMN} autres (affinez avec la recherche)</p>}
                  {!list.length && <p className="col-empty">Glissez une carte ici</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {rows !== null && tab === "anonymes" && (
        <>
          <p className="muted small">On ne sait pas de quelle entreprise viennent ces visiteurs (box internet, 4G). Si vous reconnaissez l&apos;un d&apos;eux, nommez-le : il passera dans « Entreprises ».</p>
          <div className="hidden-grid">
            {anon.slice(0, 120).map(card)}
            {!anon.length && <p className="muted">Aucun visiteur anonyme.</p>}
          </div>
        </>
      )}

      {rows !== null && tab !== "board" && tab !== "anonymes" && (
        <div className="hidden-grid">
          {(byStage.get(tab) ?? []).map(card)}
          {!(byStage.get(tab) ?? []).length && <p className="muted">Aucune carte.</p>}
        </div>
      )}
    </div>
  );
}

function VisitorCard({
  v, selected, onOpen, onNamed, onReset, onMove, onDragStart, onDragEnd, dragging,
}: {
  v: VisitorRow; selected: boolean; onOpen: () => void; onNamed: () => void; onReset?: () => void;
  onMove: (stage: Stage | null) => void;
  onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void; dragging: boolean;
}) {
  const person = v.people.find((p) => p.phone || p.email);
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const why = v.signals.filter((x) => !/Sur téléphone|Déjà contacté/.test(x)).slice(0, 2);
  const lfTitle = v.radarToo
    ? "Nommé par Leadfeeder ; Snap Lead l'a aussi reconnu ensuite par ses propres moyens"
    : `Nommé par Leadfeeder. Snap Lead avait vu la visite sans pouvoir la nommer${v.radarSawAs ? ` (${v.radarSawAs})` : ""}`;
  return (
    <article className={`vcard ${selected ? "sel" : ""} ${dragging ? "dragging" : ""} ${v.isIsp ? "is-anon" : ""}`}
      draggable onDragStart={onDragStart} onDragEnd={onDragEnd} onClick={onOpen}>
      <div className="vcard-top">
        <div className="vcard-name">
          {v.isIsp ? <span className="anon">Anonyme</span> : v.companyName}
          {v.proof && <span className={`proof proof-${v.proof}`} title={v.proofWhy}>{v.proof === "certain" ? "✓ " : v.proof === "a_verifier" ? "⚠ " : "? "}{PROOF_LABEL[v.proof]}</span>}
          {v.hubspotId && <span className="pill pill-hs" title={v.hsOwner ? `Dans HubSpot, suivi par ${v.hsOwner}` : "Déjà dans HubSpot"}>HubSpot</span>}
          {v.foundBy === "leadfeeder" && <span className="pill pill-lf" title={lfTitle}>Leadfeeder</span>}
          {v.foundBy === "snitcher" && <span className="pill pill-sn" title={lfTitle.replaceAll("Leadfeeder", "Snitcher")}>Snitcher</span>}
          {v.foundBy === "radar" && <span className="pill pill-radar" title="Identifié par Snap Lead lui-même, avant Leadfeeder">Snap Lead</span>}
        </div>
        <span className="vcard-time" title={new Date(v.lastSeen).toLocaleString("fr-FR")}>{deviceIcon(v.device)} {timeAgo(v.lastSeen)}</span>
        <CardMenu v={v} onMove={onMove} />
      </div>
      <div className="vcard-sub">
        {v.isIsp ? `via ${v.companyName}${v.city ? ` · ${v.city}` : ""}` : [v.headcount, v.city].filter(Boolean).join(" · ") || v.domain || ""}
      </div>

      {why.length > 0 && (
        <ul className="chips">
          {why.map((s) => <li key={s} className={chipClass(s)}>{s}</li>)}
        </ul>
      )}

      <div className="vcard-reach" onClick={v.isIsp ? stop : undefined}>
        {v.isIsp ? (
          v.device === "mobile" ? <span className="muted">Sur téléphone : pas identifiable</span>
            : v.ip ? <NameIp ip={v.ip} onNamed={onNamed} /> : <span className="muted">Pas identifiable</span>
        ) : person ? (
          <div className="reach-line">
            <span>📞 <b>{person.name}</b>{person.jobtitle && <span className="muted"> · {person.jobtitle}</span>}</span>
            {person.phone && <a href={`tel:${person.phone.replace(/\s/g, "")}`} onClick={stop}>{person.phone}</a>}
            {!person.phone && person.email && <a href={`mailto:${person.email}`} onClick={stop}>{person.email}</a>}
          </div>
        ) : (
          <button className="find-btn" onClick={(e) => { stop(e); onOpen(); }}>Trouver qui appeler →</button>
        )}
      </div>
      {onReset && (
        <button className="link-btn vcard-reset" onClick={(e) => { stop(e); onReset(); }} title="Annuler le déplacement manuel">
          déplacé à la main · remettre en automatique
        </button>
      )}
    </article>
  );
}

function chipClass(s: string): string {
  if (/contact \/ devis|Revenu|Espace/.test(s)) return "chip chip-hot";
  if (/vidéo/.test(s)) return "chip chip-video";
  if (/Pub|Quartier/.test(s)) return "chip chip-warm";
  return "chip";
}

/** Menu « … » en haut à droite d'une carte : supprimer, archiver, déplacer, restaurer. */
function CardMenu({ v, onMove }: { v: VisitorRow; onMove: (stage: Stage | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const act = (e: React.MouseEvent, stage: Stage | null) => {
    e.stopPropagation();
    setOpen(false);
    onMove(stage);
  };
  const inBin = v.stage === "supprime";
  return (
    <div className="vcard-menu" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button className="vcard-dots" aria-label="Actions sur la carte" title="Actions" onClick={() => setOpen((o) => !o)}>⋯</button>
      {open && (
        <div className="menu-pop" role="menu">
          {inBin ? (
            <button role="menuitem" onClick={(e) => act(e, null)}>Restaurer la carte</button>
          ) : (
            <>
              {STAGES.filter((s) => s.id !== v.stage).map((s) => (
                <button key={s.id} role="menuitem" onClick={(e) => act(e, s.id)}>Déplacer vers « {s.label} »</button>
              ))}
              {v.stage !== "archive" && <button role="menuitem" onClick={(e) => act(e, "archive")}>Archiver</button>}
              <hr />
              <button role="menuitem" className="danger"
                onClick={(e) => { if (confirm("Supprimer cette carte du tableau ? Elle part dans la corbeille, d'où vous pourrez la restaurer.")) act(e, "supprime"); else e.stopPropagation(); }}>
                Supprimer la carte
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Recherche plein texte sur une carte : entreprise, personnes, e-mails, téléphones, ville, espaces, campagne, pages. */
export function matches(v: VisitorRow, q: string): boolean {
  if (!q) return true;
  const hay = [
    v.isIsp ? "anonyme" : "", v.companyName, v.domain, v.city, v.dirigeant, v.hsOwner, v.source, v.lastPath,
    ...v.people.flatMap((p) => [p.name, p.email, p.phone, p.jobtitle]), ...v.spaces, ...v.signals, v.ipHint?.person,
  ].filter(Boolean).join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return q.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).every((w) => hay.includes(w));
}

/** Sur une carte Leadfeeder : Snap Lead avait-il aussi reconnu ce visiteur, ou seulement vu une visite anonyme ? */
export function RadarAlso({ v }: { v: VisitorRow }) {
  return v.radarToo
    ? <span className="pill pill-radar-too" title="Snap Lead l'a aussi reconnu par ses propres moyens (registre, base IP), sur une autre visite">Snap Lead aussi</span>
    : <span className="pill pill-radar-no"
        title={`Snap Lead a vu la visite sans pouvoir la nommer${v.radarSawAs ? ` (réseau : ${v.radarSawAs})` : ""} : seul ${v.foundBy === "snitcher" ? "Snitcher" : "Leadfeeder"} l'a reconnu`}>
        Pas vu par Snap Lead
      </span>;
}

