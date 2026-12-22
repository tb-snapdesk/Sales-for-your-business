import { getStore } from "./db";
import { companyIdentity, enrich } from "./identify";

/**
 * Snitcher (API v1, jeton dans SNITCHER_API_TOKEN, en-tête Authorization: Bearer).
 * Snitcher a son propre tag sur le site (chargé seulement si le visiteur accepte les cookies) et sa
 * propre base IP → entreprise. On lit ses visites (lecture seule) et on retrouve chaque visite chez nous
 * pour nommer nos « anonymes ». Snitcher ne donne ni l'IP ni l'identifiant Google Analytics : la
 * correspondance se fait sur la même page à la même minute, et seulement si un seul visiteur correspond.
 * Comme pour Leadfeeder, une entreprise nommée ainsi reste « probable », jamais « confirmée ».
 * On ne mémorise pas l'adresse IP (correspondance trop indirecte) : le cookie du navigateur suffit pour les retours.
 */

const BASE = "https://api.snitcher.com/v1";
/** Espace de travail Snitcher de Snapdesk (modifiable par SNITCHER_WORKSPACE). */
const DEFAULT_WORKSPACE = "1f1f4b32-f6bf-61be-8af4-0a58a9feac02";
/** L'API autorise 120 requêtes par minute ; on s'arrête bien avant, la suite viendra au passage suivant. */
const BUDGET = 80;

const token = () => (process.env.SNITCHER_API_TOKEN || "").trim().replace(/^["']+|["']+$/g, "").replace(/^bearer\s+/i, "").trim();
const workspace = () => (process.env.SNITCHER_WORKSPACE || DEFAULT_WORKSPACE).trim();

export function snitcherConfigured(): boolean {
  return !!token();
}

class Budget {
  used = 0;
  get left() { return BUDGET - this.used; }
}

async function sn<T>(path: string, budget: Budget): Promise<T> {
  budget.used++;
  const res = await fetch(`${BASE}/workspaces/${workspace()}${path}`, {
    headers: { authorization: `Bearer ${token()}`, accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  }).catch((e: Error) => { throw new Error(`Snitcher injoignable (${e.message}).`); });
  if (!res.ok) {
    const why = res.status === 401 || res.status === 403 ? "jeton refusé" : res.status === 429 ? "trop de requêtes" : "erreur";
    throw new Error(`Snitcher : ${why} (HTTP ${res.status}).`);
  }
  return (await res.json()) as T;
}

type SnSession = {
  uuid: string;
  organisation_uuid?: string | null;
  started_at: string;
  device_type?: string;
  views?: { url?: string; visited_at?: string }[];
};
type SnPage = { data: SnSession[]; last_page?: number };
type SnOrg = { uuid: string; name?: string; website?: string; size?: string };
type OrgInfo = { name: string; website: string | null; size: string | null };

export interface SnitcherReport {
  sessions: number;
  companies: string[];
  matchedVisits: number;
  movedPages: number;
  complete: boolean; // false : budget de requêtes atteint, la suite au prochain passage
}

const host = (u?: string | null) => { try { return u ? new URL(u.startsWith("http") ? u : `https://${u}`).hostname.replace(/^www\./, "") : null; } catch { return null; } };
const pathOf = (u?: string) => { try { return u ? new URL(u).pathname : null; } catch { return null; } };
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Fiche entreprise Snitcher, gardée dans les réglages du Radar pour ne la demander qu'une fois. */
async function org(uuid: string, budget: Budget): Promise<OrgInfo | null> {
  const store = getStore();
  const cached = await store.getSetting(`snitcher_org:${uuid}`);
  if (cached) return JSON.parse(cached) as OrgInfo;
  if (budget.left <= 0) return null;
  const r = await sn<{ data?: SnOrg } & SnOrg>(`/organisations/${uuid}`, budget);
  const o = r.data ?? r;
  if (!o?.name) return null;
  const info: OrgInfo = { name: o.name, website: o.website ?? null, size: o.size ?? null };
  await store.setSetting(`snitcher_org:${uuid}`, JSON.stringify(info));
  return info;
}

/**
 * Lit les visites Snitcher jour par jour, du dernier jour terminé jusqu'à aujourd'hui (7 jours au premier passage),
 * et nomme les visiteurs anonymes correspondants dans le Radar.
 */
export async function syncSnitcher(): Promise<SnitcherReport> {
  const store = getStore();
  const budget = new Budget();
  const report: SnitcherReport = { sessions: 0, companies: [], matchedVisits: 0, movedPages: 0, complete: true };
  const names = new Set<string>();
  const today = day(new Date());
  const doneUntil = await store.getSetting("snitcher_done_until"); // dernier jour entièrement lu
  let d = doneUntil ? new Date(new Date(doneUntil).getTime() + 86_400_000) : new Date(Date.now() - 7 * 86_400_000);
  if (day(d) > today) d = new Date(); // aujourd'hui est toujours relu : la journée n'est pas finie

  for (; day(d) <= today; d = new Date(d.getTime() + 86_400_000)) {
    const date = day(d);
    let finished = true;
    for (let page = 1; ; page++) {
      if (budget.left <= 0) { finished = false; break; }
      const r = await sn<SnPage>(`/sessions?date_from=${date}&date_to=${date}&page=${page}`, budget);
      for (const s of r.data ?? []) {
        report.sessions++;
        if (!s.organisation_uuid) continue;
        const o = await org(s.organisation_uuid, budget);
        if (!o) { finished = false; continue; }
        const domain = host(o.website);
        if ((domain && /(^|\.)snapdesk\.(co|fr|com)$/.test(domain)) || /snapdesk/i.test(o.name)) continue; // nos propres visites

        // Retrouver la visite chez nous : même page, même minute, un seul visiteur.
        const first = s.views?.[0];
        const landing = pathOf(first?.url);
        const t = new Date(first?.visited_at || s.started_at).getTime();
        const matches = await store.findVisitMatches({ gaIds: [], from: new Date(t - 2 * 60_000), to: new Date(t + 3 * 60_000), landingPath: landing });
        if (new Set(matches.map((m) => `${m.visitorId}|${m.ip}`)).size !== 1) continue;

        const identity = await companyIdentity(o.name, domain);
        await store.ensureCompany({ ...identity, source: "Snitcher" });
        if (o.size) await store.enrichCompany(identity.key, { headcount: `${o.size.replace(/\s*employees?/i, "")} salariés` }, false);
        names.add(identity.name);
        report.matchedVisits++;
        for (const m of matches) {
          if (m.visitorId) report.movedPages += await store.reattribute(identity.key, m.visitorId, null, null, "snitcher");
          else if (m.ip) report.movedPages += await store.reattributeIp(identity.key, m.ip, 1, "snitcher");
        }
        if (await store.needsEnrichment(identity.key)) await enrich(identity).catch(() => {});
      }
      if (!r.last_page || page >= r.last_page) break;
    }
    if (!finished) { report.complete = false; break; }
    if (date < today) await store.setSetting("snitcher_done_until", date);
  }
  report.companies = [...names];
  await store.setSetting("snitcher_last_sync", new Date().toISOString());
  return report;
}

/** Synchronisation automatique au plus toutes les 30 minutes (appelée à l'ouverture du Radar). */
export async function syncSnitcherIfStale(): Promise<void> {
  if (!snitcherConfigured()) return;
  const store = getStore();
  const last = await store.getSetting("snitcher_last_sync");
  if (last && Date.now() - new Date(last).getTime() < 30 * 60_000) return;
  await store.setSetting("snitcher_last_sync", new Date().toISOString()); // évite deux synchronisations en parallèle
  await syncSnitcher().catch((e) => console.error("[radar] Snitcher", (e as Error).message));
}
