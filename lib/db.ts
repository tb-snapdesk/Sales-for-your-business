import { neon } from "@neondatabase/serverless";
import { computeScore, keyPagesRegex } from "./score";
import type { CompanyPatch, CompanyRow, Hit, IpIdentity, PageviewRow, Status } from "./types";
import { STATUSES } from "./types";

/**
 * Stockage : Postgres (Neon, gratuit via le Marketplace Vercel) si DATABASE_URL
 * est défini, sinon une base en mémoire avec des données de démo pour pouvoir
 * voir l'interface tout de suite.
 */
export interface Store {
  mode: "postgres" | "demo";
  recordHit(identity: IpIdentity, hit: Hit): Promise<void>;
  listCompanies(opts: { includeIsp: boolean }): Promise<CompanyRow[]>;
  getCompany(id: string): Promise<{ company: CompanyRow; pageviews: PageviewRow[] } | null>;
  updateCompany(id: string, patch: CompanyPatch): Promise<CompanyRow | null>;
  /** Pour vérifier l'installation du tag : dernière visite reçue et volume du jour (FAI compris). */
  stats(): Promise<{ lastHit: string | null; hitsToday: number; hitsWeek: number }>;
}

const VALID_STATUS = new Set<string>(STATUSES.map((s) => s.id));
export function cleanPatch(body: Record<string, unknown>): CompanyPatch {
  const p: CompanyPatch = {};
  if (typeof body.status === "string" && VALID_STATUS.has(body.status)) p.status = body.status as Status;
  if (typeof body.owner === "string") p.owner = body.owner.slice(0, 100);
  if (typeof body.notes === "string") p.notes = body.notes.slice(0, 5000);
  if (typeof body.name === "string" && body.name.trim()) p.name = body.name.trim().slice(0, 200);
  if (body.domain === null || typeof body.domain === "string") p.domain = (body.domain as string | null)?.trim().slice(0, 200) || null;
  if (body.hubspotId === null || typeof body.hubspotId === "string") p.hubspotId = (body.hubspotId as string | null)?.trim().slice(0, 50) || null;
  return p;
}

function sessionKey(sessionId: string | null, ts: string | Date): string {
  // Sans consentement il n'y a pas d'identifiant de session : on compte alors 1 visite par jour.
  return sessionId ?? new Date(ts).toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Postgres                                                            */
/* ------------------------------------------------------------------ */

const SCHEMA = [
  `create table if not exists companies (
    id text primary key,
    name text not null,
    domain text,
    network text,
    country text,
    city text,
    is_isp boolean not null default false,
    status text not null default 'nouveau',
    owner text not null default '',
    notes text not null default '',
    hubspot_id text,
    first_seen timestamptz not null default now(),
    last_seen timestamptz not null default now()
  )`,
  `create table if not exists pageviews (
    id bigserial primary key,
    company_id text not null references companies(id) on delete cascade,
    visitor_id text,
    session_id text,
    url text not null,
    path text not null,
    title text not null default '',
    referrer text not null default '',
    utm_source text,
    utm_medium text,
    utm_campaign text,
    hubspotutk text,
    ts timestamptz not null default now()
  )`,
  `create index if not exists pageviews_company_ts on pageviews (company_id, ts desc)`,
];

function pgStore(url: string): Store {
  const sql = neon(url);
  let ready: Promise<unknown> | null = null;
  const migrate = () =>
    (ready ??= (async () => { for (const q of SCHEMA) await sql.query(q); })().catch((e) => {
      ready = null; // on retentera à la prochaine requête (ex. base en veille)
      throw e;
    }));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const toCompany = (r: any): CompanyRow => {
    const c = {
      id: r.id, name: r.name, domain: r.domain, network: r.network, country: r.country, city: r.city,
      isIsp: r.is_isp, status: r.status, owner: r.owner, notes: r.notes, hubspotId: r.hubspot_id,
      firstSeen: new Date(r.first_seen).toISOString(), lastSeen: new Date(r.last_seen).toISOString(),
      pageviews: Number(r.pv ?? 0), sessions: Number(r.sessions ?? 0), keyPageviews: Number(r.key_pv ?? 0), score: 0,
    };
    c.score = computeScore(c);
    return c;
  };

  const listQuery = (where: string) => `
    select c.*, count(p.id) as pv,
      count(distinct coalesce(p.session_id, to_char(p.ts, 'YYYY-MM-DD'))) as sessions,
      count(p.id) filter (where p.path ~* $1) as key_pv
    from companies c left join pageviews p on p.company_id = c.id
    where ${where}
    group by c.id order by c.last_seen desc limit 1000`;

  return {
    mode: "postgres",
    async recordHit(idt, hit) {
      await migrate();
      await sql.query(
        `insert into companies (id, name, domain, network, country, city, is_isp, first_seen, last_seen)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$8)
         on conflict (id) do update set last_seen = greatest(companies.last_seen, excluded.last_seen),
           city = coalesce(excluded.city, companies.city),
           domain = coalesce(companies.domain, excluded.domain)`,
        [idt.key, idt.name, idt.domain, idt.network, hit.country ?? idt.country, hit.city, idt.isIsp, hit.ts],
      );
      await sql.query(
        `insert into pageviews (company_id, visitor_id, session_id, url, path, title, referrer, utm_source, utm_medium, utm_campaign, hubspotutk, ts)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [idt.key, hit.visitorId, hit.sessionId, hit.url, hit.path, hit.title, hit.referrer,
         hit.utmSource, hit.utmMedium, hit.utmCampaign, hit.hubspotutk, hit.ts],
      );
    },
    async listCompanies({ includeIsp }) {
      await migrate();
      const rows = await sql.query(listQuery(includeIsp ? "true" : "not c.is_isp"), [keyPagesRegex().source]);
      return rows.map(toCompany);
    },
    async getCompany(id) {
      await migrate();
      const rows = await sql.query(listQuery("c.id = $2"), [keyPagesRegex().source, id]);
      if (!rows.length) return null;
      const pvs = await sql.query(
        `select * from pageviews where company_id = $1 order by ts desc limit 300`, [id]);
      return {
        company: toCompany(rows[0]),
        pageviews: pvs.map((p) => ({
          id: String(p.id), url: p.url, path: p.path, title: p.title, referrer: p.referrer,
          visitorId: p.visitor_id, utmSource: p.utm_source, utmCampaign: p.utm_campaign,
          hubspotutk: p.hubspotutk, ts: new Date(p.ts).toISOString(),
        })),
      };
    },
    async updateCompany(id, patch) {
      await migrate();
      const cols: Record<keyof CompanyPatch, string> = {
        status: "status", owner: "owner", notes: "notes", hubspotId: "hubspot_id", domain: "domain", name: "name",
      };
      const keys = Object.keys(patch) as (keyof CompanyPatch)[];
      if (keys.length) {
        const sets = keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(", ");
        await sql.query(`update companies set ${sets} where id = $1`, [id, ...keys.map((k) => patch[k])]);
      }
      return (await this.getCompany(id))?.company ?? null;
    },
    async stats() {
      await migrate();
      const [r] = await sql.query(
        `select (select max(ts) from pageviews) as last_hit,
           count(*) filter (where ts >= date_trunc('day', now())) as today,
           count(*) filter (where ts >= now() - interval '7 days') as week
         from pageviews where ts >= now() - interval '7 days'`);
      return {
        lastHit: r?.last_hit ? new Date(r.last_hit).toISOString() : null,
        hitsToday: Number(r?.today ?? 0),
        hitsWeek: Number(r?.week ?? 0),
      };
    },
  };
}

/* ------------------------------------------------------------------ */
/* Mémoire (démo)                                                      */
/* ------------------------------------------------------------------ */

interface MemCompany extends Omit<CompanyRow, "pageviews" | "sessions" | "keyPageviews" | "score"> {}
interface MemPv extends PageviewRow { companyId: string; sessionId: string | null }

function memoryStore(): Store {
  const companies = new Map<string, MemCompany>();
  const pvs: MemPv[] = [];
  seed(companies, pvs);

  const build = (c: MemCompany): CompanyRow => {
    const mine = pvs.filter((p) => p.companyId === c.id);
    const re = keyPagesRegex();
    const row = {
      ...c,
      pageviews: mine.length,
      sessions: new Set(mine.map((p) => sessionKey(p.sessionId, p.ts))).size,
      keyPageviews: mine.filter((p) => re.test(p.path)).length,
      score: 0,
    };
    row.score = computeScore(row);
    return row;
  };

  return {
    mode: "demo",
    async recordHit(idt, hit) {
      const ts = hit.ts.toISOString();
      const existing = companies.get(idt.key);
      if (existing) {
        existing.lastSeen = ts > existing.lastSeen ? ts : existing.lastSeen;
        existing.city = hit.city ?? existing.city;
      } else {
        companies.set(idt.key, {
          id: idt.key, name: idt.name, domain: idt.domain, network: idt.network,
          country: hit.country ?? idt.country, city: hit.city, isIsp: idt.isIsp,
          status: "nouveau", owner: "", notes: "", hubspotId: null, firstSeen: ts, lastSeen: ts,
        });
      }
      pvs.push({
        id: String(pvs.length + 1), companyId: idt.key, sessionId: hit.sessionId, url: hit.url, path: hit.path,
        title: hit.title, referrer: hit.referrer, visitorId: hit.visitorId, utmSource: hit.utmSource,
        utmCampaign: hit.utmCampaign, hubspotutk: hit.hubspotutk, ts,
      });
    },
    async listCompanies({ includeIsp }) {
      return [...companies.values()]
        .filter((c) => includeIsp || !c.isIsp)
        .map(build)
        .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
    },
    async getCompany(id) {
      const c = companies.get(id);
      if (!c) return null;
      return {
        company: build(c),
        pageviews: pvs.filter((p) => p.companyId === id).sort((a, b) => b.ts.localeCompare(a.ts)),
      };
    },
    async updateCompany(id, patch) {
      const c = companies.get(id);
      if (!c) return null;
      Object.assign(c, patch);
      return build(c);
    },
    async stats() {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const week = Date.now() - 7 * 86_400_000;
      const last = pvs.reduce<string | null>((m, p) => (!m || p.ts > m ? p.ts : m), null);
      return {
        lastHit: last,
        hitsToday: pvs.filter((p) => new Date(p.ts) >= today).length,
        hitsWeek: pvs.filter((p) => new Date(p.ts).getTime() >= week).length,
      };
    },
  };
}

/** Données fictives pour la démo. */
function seed(companies: Map<string, MemCompany>, pvs: MemPv[]) {
  const now = Date.now();
  const h = 3_600_000;
  const data: [string, string, string | null, string, boolean, Status, [string, string, number, string][]][] = [
    ["Atelier Nova Conseil", "Atelier Nova Conseil", "ateliernova.example", "Paris", false, "nouveau", [
      ["/", "Accueil", 2, "s1"], ["/bureaux-operes", "Nos bureaux opérés", 2, "s1"],
      ["/espaces/paris-9", "Espace Paris 9", 1.9, "s1"], ["/tarifs", "Tarifs", 1.8, "s1"],
      ["/espaces/paris-9", "Espace Paris 9", 26, "s2"], ["/contact", "Contact", 25.9, "s2"]]],
    ["Groupe Helios Ingénierie", "Helios Ingenierie SA", "helios-ing.example", "Lyon", false, "a_contacter", [
      ["/", "Accueil", 5, "a"], ["/espaces", "Nos espaces", 4.9, "a"], ["/espaces/lyon-part-dieu", "Lyon Part-Dieu", 4.8, "a"]]],
    ["Cabinet Vasseur Avocats", "Vasseur Avocats", "vasseur-avocats.example", "Paris", false, "contacte", [
      ["/blog/bureau-opere-vs-bail-classique", "Bureau opéré vs bail classique", 80, "b"],
      ["/bureaux-operes", "Nos bureaux opérés", 79.8, "b"], ["/devis", "Demander un devis", 50, "c"]]],
    ["Université de Lorvane", "Universite de Lorvane", "univ-lorvane.example", "Nantes", false, "nouveau", [
      ["/blog/amenagement-bureaux", "Aménager ses bureaux", 140, "d"]]],
    ["Meridia Software", "Meridia Software SAS", "meridia.example", "Paris", false, "en_recherche", [
      ["/", "Accueil", 200, "e"], ["/espaces/paris-2", "Espace Paris 2", 199.8, "e"], ["/visite", "Réserver une visite", 199.7, "e"],
      ["/espaces/paris-2", "Espace Paris 2", 30, "f"], ["/tarifs", "Tarifs", 29.9, "f"]]],
    ["Orange (FAI grand public)", "Orange SA", null, "Paris", true, "nouveau", [
      ["/", "Accueil", 1, "g"], ["/espaces", "Nos espaces", 0.9, "g"], ["/", "Accueil", 3, "h"]]],
    ["Free / Proxad (FAI grand public)", "Proxad / Free SAS", null, "Marseille", true, "nouveau", [
      ["/blog/amenagement-bureaux", "Aménager ses bureaux", 10, "i"]]],
  ];
  for (const [name, network, domain, city, isIsp, status, views] of data) {
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const times = views.map((v) => new Date(now - v[2] * h).toISOString()).sort();
    companies.set(id, {
      id, name, domain, network, country: "FR", city, isIsp, status,
      owner: status === "contacte" || status === "en_recherche" ? "Thomas" : "",
      notes: status === "en_recherche" ? "Cherche 15-20 postes pour mars, budget à confirmer." : "",
      hubspotId: id === "cabinet-vasseur-avocats" ? "9002" : null, firstSeen: times[0], lastSeen: times[times.length - 1],
    });
    for (const [path, title, hoursAgo, sid] of views) {
      pvs.push({
        id: String(pvs.length + 1), companyId: id, sessionId: `${id}-${sid}`, visitorId: `${id}-v`,
        url: `https://www.snapdesk.co${path}`, path, title, referrer: path === "/" ? "https://www.google.com/" : "",
        utmSource: null, utmCampaign: null, ts: new Date(now - hoursAgo * h).toISOString(),
        hubspotutk: id === "meridia-software" && sid === "f" ? "demo-utk-claire" : null,
      });
    }
  }
}

/* ------------------------------------------------------------------ */

const g = globalThis as unknown as { __radarStore?: Store };
export function getStore(): Store {
  if (!g.__radarStore) {
    g.__radarStore = process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : memoryStore();
  }
  return g.__radarStore;
}
