import { getStore } from "./db";
import { companyIdentity, enrich, personFromEmail } from "./identify";
import { proDomain, sameOrg, sharedNetwork } from "./proof";
import { identifyIp } from "./enrich";

/**
 * Leadfeeder (API publique v1, clé dans LEADFEEDER_API_KEY, en-tête X-Api-Key).
 * Leadfeeder a son propre tag sur le site et sa propre base IP → entreprise. On lit ses visites
 * (lecture seule) et on retrouve chaque visite chez nous pour mettre le bon nom sur nos « anonymes » :
 *  1. même identifiant Google Analytics (cookie _ga relevé par les deux tags), sinon
 *  2. même page d'arrivée dans la même minute, si un seul visiteur correspond.
 * Les appels Leadfeeder ne consomment pas de crédits de contacts.
 */

const BASE = "https://api.leadfeeder.com/v1";

/** Clé nettoyée : espaces, retours à la ligne, guillemets ou préfixe « Token » collés par erreur. */
function apiKey(): string {
  return (process.env.LEADFEEDER_API_KEY || "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/^(token|bearer)\s*[:=]?\s*/i, "")
    .replace(/^x-api-key\s*:\s*/i, "")
    .trim();
}

export function leadfeederConfigured(): boolean {
  return !!apiKey();
}

async function lf<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "X-Api-Key": apiKey(), accept: "application/json", "content-type": "application/json" },
    signal: AbortSignal.timeout(20000),
  }).catch((e: Error) => {
    throw new Error(`Leadfeeder injoignable (${e.message}).`);
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = "";
    try {
      const j = JSON.parse(text);
      detail = [j.code, j.message ?? j.errors?.[0]?.detail ?? j.errors?.[0]?.title].filter(Boolean).join(" – ");
    } catch { detail = text.replace(/\s+/g, " ").slice(0, 120); }
    const why = res.status === 403 || res.status === 401 ? "clé refusée ou droits insuffisants" : res.status === 429 ? "trop de requêtes" : "erreur";
    const k = apiKey();
    const hint = res.status === 401 || res.status === 403 ? ` Clé lue dans Vercel : ${k.length} caractères.` : "";
    throw new Error(`Leadfeeder : ${why} (HTTP ${res.status}${detail ? ` : ${detail}` : ""}).${hint}`);
  }
  return JSON.parse(text) as T;
}

async function accountId(): Promise<string> {
  if (process.env.LEADFEEDER_ACCOUNT_ID) return process.env.LEADFEEDER_ACCOUNT_ID;
  const r = await lf<{ data: { id: string; attributes?: { name?: string } }[] }>("/accounts");
  if (!r.data?.length) throw new Error("Leadfeeder : aucun compte accessible avec cette clé.");
  return r.data[0].id;
}

type LfCompany = {
  id: string;
  type: string;
  attributes?: {
    name?: string; url?: string; employee_range?: string; employee_count?: number;
    address?: { city?: string };
    phones?: { number?: string; blacklisted?: boolean }[];
    social_media_profiles?: { linkedin?: { url?: string }[] };
  };
};
type LfVisit = {
  id: string;
  attributes: {
    started_at: string; visit_length?: number; landing_page_path?: string; device_type?: string;
    identifiers?: { ga_client_ids?: string[]; lf_client_id?: string };
    visitor?: { email?: string; first_name?: string; last_name?: string };
  };
  relationships?: { company?: LfCompany };
};

export interface SyncReport {
  visits: number;
  companies: string[];
  matchedVisits: number;
  movedPages: number;
}

const host = (u?: string) => { try { return u ? new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, "") : null; } catch { return null; } };

/** Lit les visites Leadfeeder des `days` derniers jours et nomme les visiteurs correspondants dans le Radar. */
export async function syncLeadfeeder(days = 7): Promise<SyncReport> {
  const store = getStore();
  const account = await accountId();
  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);
  const body = JSON.stringify({ start_date: start.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10) });
  const report: SyncReport = { visits: 0, companies: [], matchedVisits: 0, movedPages: 0 };
  const names = new Set<string>();

  for (let page = 1; page <= 20; page++) {
    const r = await lf<{ data: LfVisit[]; meta?: { pagination?: { page_count?: number } } }>(
      `/web-visits?account_id=${encodeURIComponent(account)}&include=company&page[size]=100&page[num]=${page}`, { method: "POST", body });
    for (const v of r.data ?? []) {
      report.visits++;
      const c = v.relationships?.company;
      const a = c?.attributes;
      if (!c || c.type !== "company" || !a?.name) continue;
      const domain = host(a.url);
      if ((domain && /(^|\.)snapdesk\.(co|fr|com)$/.test(domain)) || /snapdesk/i.test(a.name)) continue; // nos propres visites
      const identity = await companyIdentity(a.name, domain);
      await store.ensureCompany({ ...identity, source: "Leadfeeder" });
      await store.enrichCompany(identity.key, {
        headcount: a.employee_range ? `${a.employee_range} salariés` : a.employee_count ? `${a.employee_count} salariés` : null,
      }, false);
      names.add(identity.name);

      // Retrouver la visite chez nous.
      const t = new Date(v.attributes.started_at).getTime();
      const matches = await store.findVisitMatches({
        gaIds: v.attributes.identifiers?.ga_client_ids ?? [],
        from: new Date(t - 2 * 60_000),
        to: new Date(t + 3 * 60_000),
        landingPath: v.attributes.landing_page_path ?? null,
      });
      const byGa = matches.filter((m) => m.byGa);
      // Sans identifiant commun : on n'accepte la correspondance horaire que si elle est unique.
      const chosen = byGa.length ? byGa : new Set(matches.map((m) => `${m.visitorId}|${m.ip}`)).size === 1 ? matches : [];
      if (!chosen.length) continue;
      report.matchedVisits++;
      const person = [v.attributes.visitor?.first_name, v.attributes.visitor?.last_name].filter(Boolean).join(" ") || null;
      // L'e-mail donné par le visiteur (formulaire) est une preuve plus forte que l'adresse IP :
      // s'il est d'une autre société que celle devinée par Leadfeeder, c'est l'e-mail qui gagne.
      const email = v.attributes.visitor?.email?.toLowerCase();
      const mailDomain = proDomain(email);
      let target = identity;
      if (email && mailDomain) {
        if (!sameOrg(identity.name, identity.domain, mailDomain)) {
          target = (await personFromEmail(email, person ?? "")).identity;
        } else if ((identity.domain ?? "").replace(/^www\./, "") !== mailDomain) {
          await store.updateCompany(identity.key, { domain: mailDomain }); // même société, site web corrigé d'après l'e-mail
        }
      }
      for (const m of chosen) {
        if (m.visitorId) report.movedPages += await store.reattribute(target.key, m.visitorId, null, null, "leadfeeder");
        if (m.ip) {
          report.movedPages += await store.reattributeIp(target.key, m.ip, 1, "leadfeeder");
          // IP déjà apprise pour une autre société : learnIp la marque « partagée », elle ne nomme plus personne.
          // On ne retient pas une adresse qui ne peut pas désigner une entreprise (mobile, VPN, serveur, Wi-Fi partagé…).
          const net = await identifyIp(m.ip).catch(() => null);
          const doubt = sharedNetwork(net?.category, `${net?.network ?? ""} ${net?.name ?? ""}`, m.device);
          if (!doubt) await store.learnIp(m.ip, target.key, "Leadfeeder", person);
        }
      }
      // Visiteur nommé par Leadfeeder (rare) : ajouté aux contacts de la fiche.
      if (email) {
        const note = "Visiteur identifié par Leadfeeder (e-mail déclaré dans un formulaire).";
        const existing = (await store.listContacts(target.key)).find((k) => k.email.toLowerCase() === email);
        if (!existing) await store.createContact(target.key, { name: person || email, email, notes: note });
        else if (!existing.notes) await store.updateContact(existing.id, { notes: note });
      }
      if (await store.needsEnrichment(target.key)) await enrich(target).catch(() => {});
    }
    if (!r.meta?.pagination?.page_count || page >= r.meta.pagination.page_count) break;
  }
  report.companies = [...names];
  await store.setSetting("leadfeeder_last_sync", new Date().toISOString());
  return report;
}

/** Synchronisation automatique au plus toutes les 30 minutes (appelée à l'ouverture du Radar). */
export async function syncLeadfeederIfStale(): Promise<void> {
  if (!leadfeederConfigured()) return;
  const store = getStore();
  const last = await store.getSetting("leadfeeder_last_sync");
  if (last && Date.now() - new Date(last).getTime() < 30 * 60_000) return;
  await store.setSetting("leadfeeder_last_sync", new Date().toISOString()); // évite deux synchronisations en parallèle
  await syncLeadfeeder(7).catch((e) => console.error("[radar] Leadfeeder", (e as Error).message));
}
