import { getStore } from "./db";
import { normalizeKey } from "./enrich";
import { searchEntreprises, searchTerm } from "./entreprises";
import { hubspot } from "./hubspot-server";
import type { Enrichment, IpIdentity } from "./types";

/**
 * Transformer un visiteur anonyme en visiteur identifié, sans rien écrire dans HubSpot :
 * - lien suivi personnel (?rdr=jeton) envoyé à un contact du Radar ;
 * - formulaire du site (e-mail laissé volontairement) ;
 * et enrichissement automatique des entreprises identifiées.
 */

export const WEBMAIL =
  /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|orange|wanadoo|free|sfr|neuf|laposte|bbox|numericable|club-internet)\./i;

const base = { network: null, country: null, isIsp: false } as const;

/** Entreprise du contact à qui appartient ce lien suivi. */
export async function findByToken(token: string): Promise<{ identity: IpIdentity; contactId: string } | null> {
  if (!/^[a-z0-9-]{6,40}$/i.test(token)) return null;
  const store = getStore();
  const contact = await store.contactByToken(token);
  if (!contact) return null;
  const found = await store.getCompany(contact.companyId);
  if (!found) return null;
  const c = found.company;
  return {
    contactId: contact.id,
    identity: { ...base, key: c.id, name: c.name, domain: c.domain, network: c.network, country: c.country, source: "lien suivi" },
  };
}

/** Fiche à laquelle rattacher un lead : entreprise du domaine pro, sinon nom d'entreprise saisi, sinon la personne. */
export async function identityForLead(email: string, name: string, company: string): Promise<IpIdentity> {
  const domain = email.split("@")[1]?.toLowerCase() || "";
  const pro = domain && !WEBMAIL.test(domain) ? domain : null;
  if (pro) {
    const all = await getStore().listCompanies({ includeIsp: false });
    const bare = (d: string | null) => (d || "").replace(/^www\./, "").toLowerCase();
    const existing = all.find((c) => bare(c.domain) === pro);
    if (existing) return { ...base, key: existing.id, name: existing.name, domain: existing.domain, source: "formulaire" };
    // « acme-industrie.fr » → « Acme Industrie » en attendant le vrai nom
    const label = company || pro.split(".").slice(0, -1).join(" ").replace(/[-_]+/g, " ").replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());
    return { ...base, key: normalizeKey(label), name: label, domain: pro, source: "formulaire" };
  }
  if (company) return { ...base, key: normalizeKey(company), name: company, domain: null, source: "formulaire" };
  return { ...base, key: `lead-${normalizeKey(email)}`, name: name || email, domain: null, source: "formulaire" };
}

/**
 * Enrichissement automatique d'une entreprise (une seule fois) : suivi HubSpot (lecture seule :
 * fiche, propriétaire, cycle de vie) et annuaire public (SIREN, effectif, dirigeant).
 * Tout est enregistré dans le Radar.
 */
export async function enrich(identity: IpIdentity) {
  const e: Enrichment = {};
  let complete = true;
  try {
    const hs = hubspot();
    if (hs) {
      const list = await hs.searchCompanies(identity.domain, identity.name);
      const bare = (d: string | null) => (d || "").replace(/^www\./, "").toLowerCase();
      const match = list.find((c) => identity.domain && bare(c.domain) === bare(identity.domain))
        ?? list.find((c) => normalizeKey(c.name) === identity.key);
      if (match) Object.assign(e, { hubspotId: match.id, hsOwner: match.ownerName, hsLifecycle: match.lifecycleLabel });
    }
  } catch (err) {
    complete = false;
    console.error("[radar] enrichissement HubSpot", (err as Error).message);
  }
  try {
    if (!identity.key.startsWith("lead-") && !identity.key.startsWith("contact-")) {
      const [pub] = await searchEntreprises(searchTerm(identity.name, identity.domain));
      if (pub) {
        const d = pub.dirigeants.find((x) => !x.company) ?? pub.dirigeants[0];
        Object.assign(e, { siren: pub.siren, headcount: pub.headcount, dirigeant: d ? `${d.name}${d.role ? ` (${d.role})` : ""}` : null });
      }
    }
  } catch (err) {
    complete = false;
    console.error("[radar] enrichissement annuaire", (err as Error).message);
  }
  await getStore().enrichCompany(identity.key, e, complete);
}
