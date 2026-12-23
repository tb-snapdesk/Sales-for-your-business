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
    const name = prompt("Nom de l'export", `Export du ${new Date().toLocaleDateString("fr-FR")}`);
    if (name === null) return;
    setBusy(true);
    const res = await fetch("/api/snaplead", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, emails: [...picked] }),
    });
    const d = await res.json();
    setBusy(false);
    if (!res.ok) { setMsg(d.error || "Erreur"); return; }
    setPicked(new Set());
    setMsg(`« ${d.name} » exporté (${d.leads.length}).`);
    downloadCsv(d);
    load();
  };

  if (!data) return <p className="muted">Chargement…</p>;
  if (data.error) return <p className="sl-err">{data.error}</p>;

  const pending = data.leads.filter((l) => !l.packageName && !l.hubspotChecked).length;

  return (
    <div className="sl">
      <div className="bar">
        <div className="stats">
          <span className="stat"><b>{selectable.length}</b> à qui écrire</span>
          {pending > 0 && <span className="stat" title="Vérification HubSpot en cours : rechargez dans un instant">{pending} en vérification</span>}
        </div>
        <div className="bar-right">
          <label className="check small"><input type="checkbox" checked={showPackaged} onChange={(e) => setShowPackaged(e.target.checked)} />Déjà envoyés</label>
          <button className="primary" disabled={!picked.size || busy} onClick={makePackage}>
            {picked.size ? `Exporter ${picked.size} contact${picked.size > 1 ? "s" : ""}` : "Cochez des contacts"}
          </button>
        </div>
      </div>
      {msg && <p className="toast" onClick={() => setMsg("")}>{msg}</p>}

      <table className="sl-table">
        <thead><tr>
          <th><input type="checkbox" aria-label="Tout cocher" checked={!!selectable.length && selectable.every((l) => picked.has(l.email))}
            onChange={(e) => setPicked(e.target.checked ? new Set(selectable.map((l) => l.email)) : new Set())} /></th>
          <th>Contact</th><th>Entreprise</th><th>Visite</th><th></th>
        </tr></thead>
        <tbody>
          {!shown.length && <tr><td colSpan={5} className="empty">Personne pour l&apos;instant.</td></tr>}
          {shown.map((l) => (
            <tr key={l.email} className={l.packageName || !l.hubspotChecked ? "done" : ""} onClick={() => l.hubspotChecked && !l.packageName && setPicked((p) => toggle(p, l.email))}>
              <td><input type="checkbox" disabled={!!l.packageName || !l.hubspotChecked} checked={picked.has(l.email)} readOnly /></td>
              <td><b>{l.name.includes("@") ? l.email.split("@")[0] : l.name}</b><div className="muted small">{l.email}</div></td>
              <td><a href={`/?c=${encodeURIComponent(l.companyId)}`} onClick={(e) => e.stopPropagation()}>{l.companyName}</a></td>
              <td className="small muted">{date(l.lastSeen)}</td>
              <td className="small muted">{l.packageName ?? (l.hubspotChecked ? "" : "vérification…")}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {data.packages.length > 0 && (
        <div className="sl-block">
          <h3>Exports</h3>
          <div className="chips-row">
            {data.packages.map((p) => (
              <button key={p.id} className="chip-btn" onClick={() => downloadCsv(p)} title="Télécharger à nouveau">
                {p.name} <span className="muted">· {p.leads.length}</span> ↓
              </button>
            ))}
          </div>
        </div>
      )}

      {data.toFind.length > 0 && (
        <div className="sl-block">
          <h3>Sans contact <span className="muted">· {data.toFind.length}</span>
            <button className="link-btn" onClick={() => downloadCompanies(data.toFind)}>Exporter pour Apollo ↓</button>
          </h3>
          <div className="chips-row">
            {data.toFind.map((c) => (
              <a key={c.companyId} className="chip-btn" href={`https://${c.domain}`} target="_blank" rel="noreferrer">{c.companyName}</a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
