"use client";

import { useCallback, useEffect, useState } from "react";
import type { Contact } from "@/lib/types";
import type { EntreprisePublique } from "@/lib/entreprises";
import type { HsContact } from "@/lib/hubspot";
import { DEFAULT_TITLES } from "@/lib/apollo";
import { coherentContact, proDomain, sameOrg } from "@/lib/proof";

/**
 * « Qui appeler » : les personnes déjà enregistrées dans Snap Lead, puis les décideurs trouvés
 * automatiquement (HubSpot en lecture, dirigeants déclarés, Apollo). Tout ajout se fait dans Snap Lead,
 * jamais dans HubSpot. Révéler un e-mail Apollo coûte ≈ 1 crédit : uniquement sur clic.
 */

type Suggestion = {
  key: string;
  name: string;
  title: string | null;
  source: "HubSpot" | "Dirigeant déclaré" | "Apollo";
  email?: string | null;
  phone?: string | null;
  hubspotId?: string;
  apolloId?: string;
  note?: string;
};

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export default function QuiAppeler({
  companyId, companyName, domain, confirmed, onChanged,
}: { companyId: string; companyName: string; domain: string | null; confirmed: boolean; onChanged: () => void }) {
  const base = `/api/companies/${encodeURIComponent(companyId)}`;
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [found, setFound] = useState<Suggestion[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [soft, setSoft] = useState<string[]>([]);
  const [hsDomain, setHsDomain] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: "", jobtitle: "", phone: "", email: "" });

  const loadContacts = useCallback(
    () => fetch(`${base}/contacts`).then((r) => r.json()).then((d) => setContacts(d.contacts ?? [])),
    [base],
  );

  // Recherche automatique des décideurs, toutes sources en parallèle (lecture seule, gratuit).
  const search = useCallback(async () => {
    setFound(null);
    const out: Suggestion[] = [];
    const info: string[] = [];
    const soft: string[] = [];
    const [hs, pub, ap] = await Promise.allSettled([
      fetch(`${base}/hubspot`).then((r) => r.json()),
      fetch(`${base}/entreprise`).then((r) => r.json()),
      // Apollo seulement si l'entreprise est confirmée (preuve directe de sa visite).
      confirmed ? fetch("/api/apollo/search", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId, titles: DEFAULT_TITLES }),
      }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) })) : Promise.resolve({ ok: true, people: [] }),
    ]);
    if (hs.status === "fulfilled") {
      // Visiteurs reconnus par leur cookie : toujours. Autres contacts de la fiche HubSpot : seulement
      // si leur e-mail est au domaine de l'entreprise (une fiche HubSpot porte souvent des contacts d'ailleurs).
      const hsDomain: string | null = hs.value.company?.domain ?? null;
      const mine = (hs.value.contacts ?? []).filter((c: HsContact) => {
        const d = proDomain(c.email);
        return !!d && (sameOrg(companyName, domain, d) || (!!hsDomain && sameOrg(hs.value.company.name, hsDomain, d)));
      });
      setHsDomain(hsDomain);
      const list: HsContact[] = [...(hs.value.visitors ?? []), ...mine];
      for (const c of list) out.push({ key: `hs:${c.id}`, name: c.name, title: c.jobtitle, source: "HubSpot", email: c.email, phone: c.phone, hubspotId: c.id });
      if (hs.value.state === "linked" && hs.value.company?.lifecycle === "customer") info.push(`Déjà client HubSpot (suivi par ${hs.value.company.ownerName ?? "son responsable"}) : à voir avec lui avant d'appeler.`);
    }
    if (pub.status === "fulfilled") {
      // Seulement si la société de l'annuaire est sûrement la bonne (nom exact, sans homonyme).
      const e: EntreprisePublique | undefined = (pub.value.results ?? []).find((r: EntreprisePublique) => r.siren === pub.value.verified);
      for (const d of e?.dirigeants ?? []) {
        if (d.company) continue;
        out.push({ key: `pub:${d.name}`, name: d.name, title: d.role, source: "Dirigeant déclaré",
          note: `Dirigeant déclaré de ${e!.name} (SIREN ${e!.siren}), annuaire des entreprises.` });
      }
    }
    if (ap.status === "fulfilled") {
      if (ap.value.ok) {
        for (const p of ap.value.people ?? []) {
          out.push({ key: `ap:${p.id}`, name: p.name, title: p.title, source: "Apollo", apolloId: p.id });
        }
      } else if (ap.value.error) {
        const e = String(ap.value.error);
        soft.push(/non configurée/.test(e) ? "Apollo n'est pas branché : la recherche s'y fera une fois la clé ajoutée dans Vercel."
          : /Site web/.test(e) ? "Apollo : site web de l'entreprise inconnu (à renseigner dans « Tout le détail »)."
          : `Apollo : ${e.split(".")[0]}.`);
      }
    }
    // Sans doublon (même personne trouvée par plusieurs sources)
    const seen = new Set<string>();
    setFound(out.filter((s) => (seen.has(norm(s.name)) ? false : (seen.add(norm(s.name)), true))));
    setNotes(info);
    setSoft(soft);
  }, [base, companyId, companyName, domain, confirmed]);

  useEffect(() => {
    loadContacts();
    search();
  }, [loadContacts, search]);

  const add = async (s: Suggestion) => {
    setBusy(s.key);
    setMsg(null);
    let res: Response;
    if (s.apolloId) {
      res = await fetch("/api/apollo/reveal", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId, ids: [s.apolloId] }),
      });
    } else {
      res = await fetch(`${base}/contacts`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: s.name, jobtitle: s.title ?? "", email: s.email ?? "", phone: s.phone ?? "", hubspotId: s.hubspotId, notes: s.note }),
      });
    }
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok && res.status !== 409) return setMsg(d.error || "Erreur");
    if (s.apolloId && !d.added?.length) setMsg("Apollo n'a pas pu donner les coordonnées de cette personne.");
    await loadContacts();
    onChanged();
  };

  const addManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("manual");
    const res = await fetch(`${base}/contacts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(draft) });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setMsg(d.error || "Erreur");
    setDraft({ name: "", jobtitle: "", phone: "", email: "" });
    setAdding(false);
    await loadContacts();
    onChanged();
  };

  const known = new Set((contacts ?? []).map((c) => norm(c.name)));
  const suggestions = (found ?? []).filter((s) => !known.has(norm(s.name)));
  const reachable = (contacts ?? []).filter((c) => coherentContact(c, { name: companyName, domain }, hsDomain)).sort((a, b) => Number(!!(b.phone || b.email)) - Number(!!(a.phone || a.email)));
  const linkedin = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(
    `${companyName.replace(/\(.*?\)/g, "")} office manager OR DAF OR RH OR CEO`)}`;

  return (
    <section className="blk">
      <h3>Qui appeler</h3>
      {notes.map((n) => <p key={n} className="warn small">{n}</p>)}

      {contacts === null ? <p className="muted small">Chargement…</p> : reachable.length > 0 && (
        <ul className="people">
          {reachable.map((c) => (
            <li key={c.id}>
              <div><b>{c.name}</b>{c.jobtitle && <span className="muted"> · {c.jobtitle}</span>}</div>
              <div className="people-reach">
                {c.phone && <a className="btn-call" href={`tel:${c.phone.replace(/\s/g, "")}`}>📞 {c.phone}</a>}
                {c.email && <a className="btn-mail" href={`mailto:${c.email}`}>✉️ {c.email}</a>}
                {!c.phone && !c.email && <span className="muted small">pas encore de coordonnées</span>}
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="sub">{reachable.length ? "Autres décideurs trouvés" : "Décideurs trouvés"}</div>
      {found === null && <p className="muted small">Recherche dans HubSpot, l&apos;annuaire des entreprises et Apollo…</p>}
      {found !== null && !suggestions.length && (
        <p className="muted small">Personne de plus. Essayez <a href={linkedin} target="_blank" rel="noreferrer">LinkedIn</a> ou ajoutez la personne à la main.</p>
      )}
      <ul className="people">
        {suggestions.map((s) => (
          <li key={s.key}>
            <div>
              <b>{s.name}</b>{s.title && <span className="muted"> · {s.title}</span>}
              <span className="src">{s.source}</span>
            </div>
            <button className="small-btn" disabled={busy === s.key} onClick={() => add(s)}
              title={s.apolloId ? "Récupère l'e-mail et le téléphone dans Apollo (≈ 1 crédit) et ajoute la personne à Snap Lead" : "Ajoute la personne aux contacts de Snap Lead (rien n'est écrit dans HubSpot)"}>
              {busy === s.key ? "…" : s.apolloId ? "Voir ses coordonnées (1 crédit)" : "Ajouter"}
            </button>
          </li>
        ))}
      </ul>
      {msg && <p className="error small">{msg}</p>}
      {!confirmed && <p className="muted small">🔒 Recherche Apollo fermée : l&apos;entreprise n&apos;est pas confirmée. Elle s&apos;ouvre dès qu&apos;une preuve directe existe (formulaire, clic dans un e-mail, IP au nom de l&apos;entreprise).</p>}
      {soft.map((n) => <p key={n} className="muted small">{n}</p>)}

      {adding ? (
        <form className="quick-add" onSubmit={addManual}>
          <input autoFocus placeholder="Prénom Nom *" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input placeholder="Fonction" value={draft.jobtitle} onChange={(e) => setDraft({ ...draft, jobtitle: e.target.value })} />
          <input placeholder="Téléphone" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
          <input placeholder="E-mail" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
          <div>
            <button className="primary" disabled={!draft.name.trim() || busy === "manual"}>Ajouter</button>{" "}
            <button type="button" className="ghost" onClick={() => setAdding(false)}>Annuler</button>
          </div>
        </form>
      ) : (
        <p className="small">
          <button className="link-btn" onClick={() => setAdding(true)}>+ Ajouter une personne à la main</button>
          {" · "}<a href={linkedin} target="_blank" rel="noreferrer">Chercher sur LinkedIn</a>
          {domain && <> · <a href={`https://${domain.replace(/^www\./, "")}`} target="_blank" rel="noreferrer">Site web</a></>}
        </p>
      )}
    </section>
  );
}
