import { getStore } from "./db";
import { apolloConfigured } from "./apollo";
import { hubspot } from "./hubspot-server";
import { proDomain, sameOrg } from "./proof";

/**
 * Snap Lead : les adresses e-mail prêtes pour une séquence.
 * Une adresse n'entre que si les trois conditions sont réunies :
 *  1. l'entreprise est CONFIRMÉE (preuve directe de sa visite : formulaire, lien d'e-mail, cookie HubSpot…) ;
 *  2. l'adresse est professionnelle et au domaine de cette entreprise (pas de gmail, pas d'autre société) ;
 *  3. ni l'entreprise ni l'adresse ne sont dans HubSpot (vérifié en lecture seule, résultat mémorisé).
 * Les packages sont enregistrés dans le Radar uniquement.
 */

export const SNAPLEAD_TITLES = [
  "DRH", "Directeur des ressources humaines", "Responsable RH", "Head of People", "CHRO",
  "Fondateur", "Co-fondateur", "Founder", "Co-founder", "CEO", "Directeur général", "Président",
];

export interface Lead {
  email: string;
  name: string;
  jobtitle: string;
  companyId: string;
  companyName: string;
  domain: string | null;
  lastSeen: string;
  pageviews: number;
  origin: "Apollo" | "Radar";
  hubspotChecked: boolean;
  packageName: string | null;
}

export interface LeadPackage {
  id: string;
  name: string;
  createdAt: string;
  leads: Pick<Lead, "email" | "name" | "jobtitle" | "companyName" | "domain">[];
}

export interface ToFind {
  companyId: string;
  companyName: string;
  domain: string;
  lastSeen: string;
  pageviews: number;
}

const PKG_KEY = "snaplead_packages";
const HIDDEN_ID = /^(snapdesk|personne-|contact-)/;

export async function listPackages(): Promise<LeadPackage[]> {
  const raw = await getStore().getSetting(PKG_KEY);
  try { return raw ? (JSON.parse(raw) as LeadPackage[]) : []; } catch { return []; }
}

/**
 * L'adresse est-elle dans HubSpot ? Lecture seule, réponse mémorisée dans le Radar.
 * null : pas encore vérifiée (HubSpot absent, erreur, ou quota de vérifications du chargement atteint).
 */
async function inHubSpot(email: string, budget: { left: number }): Promise<boolean | null> {
  const store = getStore();
  const key = `snaplead_hs:${email}`;
  const cached = await store.getSetting(key);
  if (cached === "oui") return true;
  if (cached === "non") return false;
  const hs = hubspot();
  if (!hs || budget.left <= 0) return null;
  budget.left--;
  try {
    const found = await hs.contactByEmail(email);
    await store.setSetting(key, found ? "oui" : "non");
    return !!found;
  } catch {
    return null;
  }
}

export async function snapLeads() {
  const store = getStore();
  const [visitors, companies, packages] = await Promise.all([
    store.listVisitors(), store.listCompanies({ includeIsp: false }), listPackages(),
  ]);

  // Entreprises confirmées : au moins une visite avec preuve directe.
  // « Vraie visite » : plus d'une page, ou une autre page que l'accueil (écarte les robots d'hébergeurs
  // qui ne chargent que la page d'accueil depuis une adresse enregistrée à leur nom).
  const certain = new Map<string, { lastSeen: string; pageviews: number; real: boolean }>();
  for (const v of visitors) {
    if (v.proof !== "certain") continue;
    const cur = certain.get(v.companyId);
    certain.set(v.companyId, {
      lastSeen: !cur || v.lastSeen > cur.lastSeen ? v.lastSeen : cur.lastSeen,
      pageviews: (cur?.pageviews ?? 0) + v.pageviews,
      real: !!cur?.real || v.pageviews >= 2 || (v.lastPath || "/") !== "/",
    });
  }
  const packaged = new Map<string, string>();
  for (const p of packages) for (const l of p.leads) if (!packaged.has(l.email)) packaged.set(l.email, p.name);

  const leads: Lead[] = [];
  const toFind: ToFind[] = [];
  let inHubspotCount = 0;
  let unsureSite = 0;
  const budget = { left: 40 }; // vérifications HubSpot par chargement ; les suivantes au prochain

  for (const c of companies) {
    const seen = certain.get(c.id);
    if (!seen || !seen.real || HIDDEN_ID.test(c.id) || /^\(sans nom\)$/.test(c.name)) continue;
    if (c.hubspotId) { inHubspotCount++; continue; }
    const contacts = await store.listContacts(c.id);
    const good = contacts.filter((p) => {
      const d = proDomain(p.email);
      return !p.hubspotId && d && sameOrg(c.name, c.domain, d);
    });
    let kept = 0;
    for (const p of good) {
      const email = p.email.trim().toLowerCase();
      if (leads.some((l) => l.email === email)) continue;
      const hs = await inHubSpot(email, budget);
      if (hs) { inHubspotCount++; continue; }
      kept++;
      leads.push({
        email, name: p.name, jobtitle: p.jobtitle, companyId: c.id, companyName: c.name, domain: c.domain,
        lastSeen: seen.lastSeen, pageviews: seen.pageviews,
        origin: /apollo/i.test(p.notes) ? "Apollo" : "Radar",
        hubspotChecked: hs === false, packageName: packaged.get(email) ?? null,
      });
    }
    // Apollo seulement si le site est sûr : il doit correspondre au nom de l'entreprise.
    if (!kept && c.domain) {
      if (!sameOrg(c.name, null, c.domain)) { unsureSite++; continue; }
      toFind.push({ companyId: c.id, companyName: c.name, domain: c.domain, lastSeen: seen.lastSeen, pageviews: seen.pageviews });
    }
  }

  leads.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  toFind.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  return {
    leads, toFind, packages: [...packages].reverse(),
    confirmedCompanies: certain.size, inHubspot: inHubspotCount, unsureSite,
    apollo: apolloConfigured(), hubspot: !!hubspot(), titles: SNAPLEAD_TITLES,
  };
}

/** Crée un package avec les adresses choisies (seulement celles qui remplissent encore les conditions). */
export async function createPackage(name: string, emails: string[]): Promise<LeadPackage> {
  const { leads } = await snapLeads();
  const wanted = new Set(emails.map((e) => e.trim().toLowerCase()));
  // Seules les adresses dont on a vérifié l'absence dans HubSpot partent en séquence.
  const chosen = leads.filter((l) => wanted.has(l.email) && l.hubspotChecked);
  if (!chosen.length) throw new Error("Aucune des adresses choisies ne remplit les conditions de Snap Lead.");
  const packages = await listPackages();
  const pkg: LeadPackage = {
    id: `p${Date.now().toString(36)}`,
    name: name.trim().slice(0, 80) || `Package du ${new Date().toLocaleDateString("fr-FR")}`,
    createdAt: new Date().toISOString(),
    leads: chosen.map(({ email, name, jobtitle, companyName, domain }) => ({ email, name, jobtitle, companyName, domain })),
  };
  await getStore().setSetting(PKG_KEY, JSON.stringify([...packages, pkg]));
  return pkg;
}
