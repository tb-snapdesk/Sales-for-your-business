import { getStore, SHARED_IP_NETWORK } from "./db";
import { identifyIp, normalizeKey } from "./enrich";
import { searchEntreprises, searchTerm, verifiedEntreprise } from "./entreprises";
import { proDomain, sameOrg } from "./proof";
import { hubspot } from "./hubspot-server";
import type { Contact, Enrichment, IpIdentity } from "./types";
import type { HsContact } from "./hubspot";

/** Identification des personnes et entreprises, et enrichissement (rien n'est jamais écrit dans HubSpot). */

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
        // Seulement ceux dont l'e-mail est au domaine de l'entreprise : une fiche HubSpot porte souvent des contacts d'autres sociétés.
        const mine = (await hs.companyContacts(match.id)).filter((k) => {
          const d = proDomain(k.email);
          return !!d && (sameOrg(identity.name, identity.domain, d) || sameOrg(match.name, match.domain, d));
        });
        await importHubSpotContacts(identity.key, mine);
      }
    }
  } catch (err) {
    complete = false;
    console.error("[radar] enrichissement HubSpot", (err as Error).message);
  }
  try {
    if (!identity.key.startsWith("personne-") && !identity.key.startsWith("contact-")) {
      const pub = verifiedEntreprise(await searchEntreprises(searchTerm(identity.name, identity.domain)), identity.name);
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

const base = { network: null, country: null, isIsp: false } as const;
const bare = (d: string | null) => (d || "").replace(/^www\./, "").toLowerCase();
const title = (s: string) => s.replace(/[-_.]+/g, " ").trim().replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());

/** Fiche Radar existante (même id, même domaine ou même fiche HubSpot), sinon nouvelle fiche. */
export async function companyIdentity(name: string, domain: string | null, hubspotId: string | null = null): Promise<IpIdentity> {
  const all = await getStore().listCompanies({ includeIsp: false });
  const key = normalizeKey(name);
  const found = all.find((c) => c.id === key)
    ?? (domain ? all.find((c) => bare(c.domain) === bare(domain)) : undefined)
    ?? (hubspotId ? all.find((c) => c.hubspotId === hubspotId) : undefined);
  if (found) return { ...base, key: found.id, name: found.name, domain: found.domain, source: "radar" };
  return { ...base, key, name, domain: domain ? bare(domain) : null, source: "radar" };
}

/**
 * À qui appartient cet e-mail : contact du Radar, sinon contact HubSpot (lu), sinon déduit de l'adresse.
 * La fiche entreprise et le contact sont créés dans le Radar au besoin.
 */
export async function personFromEmail(rawEmail: string, nameHint = ""): Promise<{ identity: IpIdentity; contact: Contact }> {
  const store = getStore();
  const email = rawEmail.trim().toLowerCase();
  const existing = await store.contactByEmail(email);
  if (existing) {
    const found = await store.getCompany(existing.companyId);
    if (found) {
      const c = found.company;
      return { identity: { ...base, key: c.id, name: c.name, domain: c.domain, source: "radar" }, contact: existing };
    }
  }
  const domain = email.split("@")[1] || "";
  const pro = domain && !WEBMAIL.test(domain) ? domain : null;
  let hsHit: Awaited<ReturnType<NonNullable<ReturnType<typeof hubspot>>["contactByEmail"]>> = null;
  try {
    hsHit = (await hubspot()?.contactByEmail(email)) ?? null;
  } catch (e) {
    console.error("[radar] HubSpot (e-mail)", (e as Error).message);
  }
  const personName = hsHit?.contact.name && hsHit.contact.name !== email ? hsHit.contact.name
    : nameHint || title(email.split("@")[0]);
  const identity = hsHit?.company
    ? await companyIdentity(hsHit.company.name, hsHit.company.domain, hsHit.company.id)
    : pro
      ? await companyIdentity(title(pro.split(".").slice(0, -1).join(" ")), pro)
      : { ...base, key: `personne-${normalizeKey(email)}`, name: personName, domain: null, source: "radar" };
  await store.ensureCompany(identity);
  const contacts = await store.listContacts(identity.key);
  const contact = contacts.find((c) => c.email.toLowerCase() === email) ?? await store.createContact(identity.key, {
    name: personName, email, phone: hsHit?.contact.phone ?? "", jobtitle: hsHit?.contact.jobtitle ?? "",
    hubspotId: hsHit?.contact.id ?? null, notes: "",
  });
  return { identity, contact };
}

/**
 * Visiteur déclaré : preuve directe (formulaire du site, lien d'un e-mail portant l'identifiant du contact).
 * Ses visites passent sous son entreprise, il est ajouté aux contacts du Radar, et si son IP est une box
 * (pas la 4G, pas un serveur, pas un VPN) le Radar retient que c'est celle de son entreprise : ses collègues
 * seront reconnus sans rien remplir. HubSpot est seulement lu.
 */
export async function declared(em: string | null, rk: string | null, visitorId: string | null, ip: string, link = !em) {
  const viaLink = link;
  let email = em;
  if (!email && rk) email = (await hubspot()?.emailOfContact(rk))?.toLowerCase() ?? null;
  if (!email || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return;
  const how = viaLink ? "lien d'un e-mail" : "formulaire du site";
  const store = getStore();
  const { identity, contact } = await personFromEmail(email);
  if (!contact.notes) {
    await store.updateContact(contact.id, { notes: viaLink ? "Reconnu par le lien d'un e-mail." : "E-mail déclaré dans un formulaire du site." });
  }
  await store.claimVisit(identity.key, visitorId, ip || null, how);
  // Adresse e-mail personnelle (Gmail…) : on connaît la personne, pas son entreprise ; son IP n'apprend rien.
  const pro = !WEBMAIL.test(email.split("@")[1]);
  const net = ip ? await identifyIp(ip) : null;
  const box = !!net?.isIsp && !SHARED_IP_NETWORK.test(`${net.network ?? ""} ${net.name}`) && !["mobile", "hebergeur", "vpn"].includes(net.category ?? "");
  if (pro && ip && box) {
    await store.learnIp(ip, identity.key, how, contact.name); // marquée « partagée » si une autre société s'y déclare
    await store.reattributeIp(identity.key, ip, 7);
  }
  if (await store.needsEnrichment(identity.key)) await enrich(identity);
}
