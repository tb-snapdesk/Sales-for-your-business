import { getStore } from "./db";
import { normalizeKey } from "./enrich";
import { searchEntreprises, searchTerm } from "./entreprises";
import { hubspot } from "./hubspot-server";
import type { Enrichment, IpIdentity } from "./types";
import type { HsContact } from "./hubspot";

/** Enrichissement automatique des entreprises identifiées (rien n'est jamais écrit dans HubSpot). */

export const WEBMAIL =
  /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|orange|wanadoo|free|sfr|neuf|laposte|bbox|numericable|club-internet)\./i;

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
      if (match) {
        Object.assign(e, { hubspotId: match.id, hsOwner: match.ownerName, hsLifecycle: match.lifecycleLabel });
        // Les contacts HubSpot de l'entreprise sont copiés dans le Radar : on voit tout de suite qui appeler.
        await importHubSpotContacts(identity.key, await hs.companyContacts(match.id));
      }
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

/** Copie dans le Radar (pas dans HubSpot) les contacts HubSpot d'une entreprise, sans doublon. */
export async function importHubSpotContacts(companyId: string, list: HsContact[]) {
  const store = getStore();
  const existing = await store.listContacts(companyId);
  for (const k of list.slice(0, 15)) {
    const email = (k.email || "").toLowerCase();
    if (existing.some((c) => c.hubspotId === k.id || (email && c.email.toLowerCase() === email))) continue;
    await store.createContact(companyId, {
      name: k.name, jobtitle: k.jobtitle ?? "", email: k.email ?? "", phone: k.phone ?? "", hubspotId: k.id,
      notes: "Contact HubSpot de l'entreprise, copié automatiquement à sa visite du site.",
    });
  }
}
