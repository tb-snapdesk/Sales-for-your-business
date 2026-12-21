import { neon } from "@neondatabase/serverless";
import { computeScore, keyPagesRegex } from "./score";
import { classify } from "./stage";
import { CATEGORY_LABEL, type NetCategory } from "./ipbase";
import { coherentContact, proofOf, type Proof } from "./proof";
import type {
  Activity, ActivityInput, ActivityType, CompanyPatch, CompanyRow, Contact, ContactInput, Hit, IpIdentity, PageviewRow, Status,
  VisitRaw, VisitorRow, Enrichment, IpHint, Stage,
} from "./types";
import { ACTIVITY_TYPES, STATUSES } from "./types";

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

  // Contacts et suivi (uniquement dans le Radar)
  listContacts(companyId: string): Promise<Contact[]>;
  createContact(companyId: string, input: ContactInput & { name: string }): Promise<Contact>;
  updateContact(id: string, input: ContactInput): Promise<Contact | null>;
  deleteContact(id: string): Promise<boolean>;
  listActivities(companyId: string): Promise<Activity[]>;
  createActivity(companyId: string, input: ActivityInput): Promise<Activity>;
  updateActivity(id: string, input: { done?: boolean }): Promise<Activity | null>;
  deleteActivity(id: string): Promise<boolean>;

  // Visiteurs
  listVisitors(since?: Date): Promise<VisitorRow[]>;
  /** Réserve l'envoi du récapitulatif du jour (false s'il est déjà parti). */
  claimDigest(day: string): Promise<boolean>;
  /** Annule la réservation si l'envoi a échoué, pour réessayer. */
  releaseDigest(day: string): Promise<void>;
  /** Entreprise (hors FAI) à laquelle ce navigateur a déjà été rattaché, s'il y en a une. */
  knownCompanyFor(visitorId: string | null, hubspotutk: string | null, ip?: string | null): Promise<IpIdentity | null>;
  /** Rattache à cette entreprise les visites passées du même navigateur (ou de la même IP fixe) restées sous un FAI. */
  reattribute(companyId: string, visitorId: string | null, hubspotutk: string | null, ip?: string | null, by?: FoundBy): Promise<number>;
  /** Enrichissement automatique (HubSpot lu, annuaire public) : enregistré dans le Radar. */
  needsEnrichment(id: string): Promise<boolean>;
  /** complete = false : une source a échoué, on réessaiera à la prochaine visite. */
  enrichCompany(id: string, e: Enrichment, complete?: boolean): Promise<void>;

  // Apprentissage des adresses IP (box pro / perso) : IP → entreprise
  /** Mémorise qu'une IP appartient à une entreprise. Une IP vue pour deux entreprises différentes est
   *  marquée « partagée » (coworking, Wi-Fi d'immeuble) et n'est plus utilisée. manual = nommée à la main. */
  learnIp(ip: string, companyId: string, source: string, person: string | null, manual?: boolean): Promise<void>;
  /** Entreprise apprise pour cette IP (90 jours, sans limite si nommée à la main). */
  companyForIp(ip: string): Promise<IpIdentity | null>;
  /** Passe sous cette entreprise les visites anonymes venues de cette IP (days = null : toutes). */
  reattributeIp(companyId: string, ip: string, days: number | null, by?: FoundBy): Promise<number>;
  ensureCompany(identity: IpIdentity): Promise<void>;
  /**
   * Le visiteur s'est déclaré (formulaire, lien d'un e-mail) : toutes les visites de son navigateur, et celles
   * de la dernière demi-heure depuis son IP, passent sous son entreprise, quelle que soit celle devinée avant.
   */
  claimVisit(companyId: string, visitorId: string | null, ip: string | null, how: string): Promise<number>;
  contactByEmail(email: string): Promise<Contact | null>;

  // Leadfeeder : retrouver chez nous une visite vue par Leadfeeder
  /** Visites anonymes (sous un opérateur) correspondant à une visite Leadfeeder : même identifiant Google
   *  Analytics, sinon même page d'arrivée à la même minute. */
  findVisitMatches(m: { gaIds: string[]; from: Date; to: Date; landingPath: string | null }): Promise<{ visitorId: string | null; ip: string | null; byGa: boolean; device?: string | null }[]>;
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  /** Colonne choisie à la main pour un visiteur (null : retour au classement automatique). */
  setVisitorStage(key: string, stage: Stage | null): Promise<void>;
  /** Colonne choisie à la main pour un visiteur, s'il y en a une. */
  getVisitorStage(key: string): Promise<Stage | null>;
}

/** Qui a identifié une visite : le Radar lui-même, ou Leadfeeder (visite anonyme nommée par Leadfeeder). */
export type FoundBy = "radar" | "leadfeeder";
const foundByOf = (source: string): FoundBy => (/leadfeeder/i.test(source) ? "leadfeeder" : "radar");

export type VisitorCompany = {
  name: string; isIsp: boolean; city: string | null; domain: string | null; status: Status; hubspotId: string | null;
  hsOwner: string | null; hsLifecycle: string | null; headcount: string | null; dirigeant: string | null;
};

/** Réseaux mobiles (IP partagées entre des milliers d'abonnés) : on ne s'en sert jamais pour reconnaître quelqu'un. */
/** Nom de la plage et de l'opérateur, tels que le registre les donne pour une adresse anonyme. */
const netNameOf = (idt: IpIdentity) => (idt.isIsp ? [idt.network, idt.name].filter(Boolean).join(" · ") || null : null);

/** Une adresse apprise nomme l'entreprise pendant 90 jours après sa dernière visite : chaque retour remet le compteur à zéro. Les lignes ne sont jamais effacées. */
export const IP_MEMORY_DAYS = 90;

export const SHARED_IP_NETWORK = /mobile|gprs|umts|lte|cgn|3g|4g|5g/i;

/** Regroupe les pages vues par visiteur : cookie visiteur, sinon IP, sinon entreprise + jour. */
export function buildVisitors(
  rows: VisitRaw[],
  companies: Map<string, VisitorCompany>,
  people: Map<string, VisitorRow["people"]>,
  ipHints: Map<string, IpHint> = new Map(),
  stages: Map<string, Stage> = new Map(),
): VisitorRow[] {
  const re = keyPagesRegex();
  const groups = new Map<string, VisitRaw[]>();
  for (const r of rows) {
    const key = r.visitorId ? `v:${r.visitorId}` : r.ip ? `ip:${r.ip}` : `j:${r.companyId}:${r.ts.slice(0, 10)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }
  const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const out: VisitorRow[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.ts.localeCompare(b.ts));
    const last = list[list.length - 1];
    const c = companies.get(last.companyId);
    const firstExternal = list.find((p) => p.utmCampaign || p.utmSource || (p.referrer && hostOf(p.referrer) !== hostOf(p.url)));
    const source = firstExternal
      ? firstExternal.utmCampaign || firstExternal.utmSource || hostOf(firstExternal.referrer)
      : null;
    const isIsp = c?.isIsp ?? true;
    const ppl = c && !c.isIsp ? people.get(last.companyId) ?? [] : [];
    const sessions = new Set(list.map((p) => sessionKey(p.sessionId, p.ts))).size;
    const device = [...list].reverse().find((p) => p.device)?.device ?? null;
    const manual = stages.get(key) ?? null;
    const cls = classify({
      companyName: c?.name ?? "", visits: list, sessions, isIsp, known: !isIsp && (!!c?.hubspotId || ppl.length > 0),
      status: isIsp ? "nouveau" : c?.status ?? "nouveau", device, manual,
    });
    // Qui l'a trouvé en premier : la plus ancienne identification parmi ses visites.
    let foundBy: VisitorRow["foundBy"] = null;
    if (!isIsp) {
      let first = "";
      for (const p of list) {
        if (companies.get(p.companyId)?.isIsp ?? true) continue; // visite restée anonyme
        const at = p.foundAt ?? p.ts;
        const by = p.foundBy ?? "radar"; // visites d'avant le suivi : enregistrées déjà identifiées par le Radar
        if (!first || at < first) { first = at; foundBy = by; }
      }
    }
    // Leadfeeder : le Radar l'a-t-il aussi reconnu de lui-même, et comment voyait-il la visite ?
    let radarToo = false;
    let radarSawAs: string | null = null;
    if (foundBy === "leadfeeder") {
      for (const p of list) {
        if (companies.get(p.companyId)?.isIsp ?? true) continue;
        // Seule une reconnaissance par ses propres moyens compte : pas un navigateur ou une IP que Leadfeeder lui a appris,
        // ni une visite d'avant le suivi (source inconnue).
        if ((p.foundBy ?? "radar") === "radar" && p.resolvedBy && !/leadfeeder|historique|apprise/i.test(p.resolvedBy)) radarToo = true;
        if (p.foundBy === "leadfeeder" && p.netCategory && !radarSawAs) radarSawAs = CATEGORY_LABEL[p.netCategory as NetCategory] ?? null;
      }
    }
    const pr = isIsp || !c ? null : proofOf({
      companyId: last.companyId, company: c, contacts: ppl,
      visits: list.filter((p) => !(companies.get(p.companyId)?.isIsp ?? true)),
      ipSource: (ip) => ipHints.get(ip) ?? null,
    });
    out.push({
      ...cls, stageManual: !!manual, foundBy, radarToo, radarSawAs, proof: pr?.proof ?? null, proofWhy: pr?.why ?? "",
      key, companyId: last.companyId, companyName: c?.name ?? last.companyId, isIsp: c?.isIsp ?? true,
      people: c ? ppl.filter((k) => coherentContact(k, c)) : ppl,
      ipHint: ipHints.get([...list].reverse().find((p) => p.ip)?.ip ?? "") ?? null,
      domain: c?.domain ?? null, status: c?.status ?? "nouveau", hubspotId: c?.hubspotId ?? null,
      hsOwner: c?.hsOwner ?? null, hsLifecycle: c?.hsLifecycle ?? null, headcount: c?.headcount ?? null, dirigeant: c?.dirigeant ?? null,
      city: c?.city ?? null, firstSeen: list[0].ts, lastSeen: last.ts, pageviews: list.length,
      sessions,
      keyPageviews: list.filter((p) => re.test(p.path)).length,
      source: source ? source.replace(/^[0-9a-f]{20,}\.safeframe\.googlesyndication\.com$/, "Google Display") : null,
      lastPath: last.path, ip: [...list].reverse().find((p) => p.ip)?.ip ?? null, cookie: !!last.visitorId,
      device,
    });
  }
  return out.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)); // pas de plafond : les anonymes de moins de 3 pages sont écartés à l'affichage, les identifiés ne doivent jamais être coupés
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

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);

/** Nettoie les champs d'un contact envoyés par le navigateur. */
export function cleanContact(body: Record<string, unknown>): ContactInput {
  const c: ContactInput = {};
  const fields: [keyof ContactInput, number][] = [
    ["name", 150], ["jobtitle", 150], ["email", 200], ["phone", 50], ["linkedin", 300], ["notes", 3000],
  ];
  for (const [k, max] of fields) {
    const v = str(body[k], max);
    if (v !== undefined) (c as Record<string, string>)[k] = v;
  }
  if (body.hubspotId === null || typeof body.hubspotId === "string") c.hubspotId = str(body.hubspotId, 50) || null;
  return c;
}

const VALID_ACTIVITY = new Set<string>(ACTIVITY_TYPES.map((t) => t.id));
/** Nettoie un échange / une relance. Renvoie null si le contenu est invalide. */
export function cleanActivity(body: Record<string, unknown>): ActivityInput | null {
  const type = typeof body.type === "string" && VALID_ACTIVITY.has(body.type) ? (body.type as ActivityType) : null;
  const text = str(body.body, 5000) ?? "";
  let dueAt: string | null = null;
  if (typeof body.dueAt === "string" && body.dueAt) {
    const d = new Date(body.dueAt);
    if (Number.isNaN(d.getTime())) return null;
    dueAt = d.toISOString();
  }
  if (!type || (!text && !dueAt)) return null;
  return {
    type,
    body: text,
    dueAt,
    contactId: typeof body.contactId === "string" && body.contactId ? body.contactId : null,
    author: str(body.author, 100) ?? "",
  };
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
  // Adresse IP du visiteur, effacée automatiquement après IP_RETENTION_DAYS jours (RGPD).
  `alter table pageviews add column if not exists ip text`,
  // Récapitulatifs envoyés (un par jour, pour ne jamais l'envoyer deux fois).
  `create table if not exists digests (day date primary key, sent_at timestamptz not null default now())`,
  `alter table companies add column if not exists siren text`,
  `alter table companies add column if not exists headcount text`,
  `alter table companies add column if not exists hs_owner text`,
  `alter table companies add column if not exists hs_lifecycle text`,
  `alter table companies add column if not exists dirigeant text`,
  `alter table companies add column if not exists enriched_at timestamptz`,
  `alter table pageviews add column if not exists device text`,
  `alter table pageviews add column if not exists ga_client_id text`,
  // Mesure : quelle couche a identifié la visite (registre, base IP, cookie HubSpot…) et type de réseau.
  `alter table pageviews add column if not exists resolved_by text`,
  `alter table pageviews add column if not exists net_category text`,
  // Ce que le registre dit de l'adresse (nom de la plage, opérateur) : sert à contrôler les noms donnés par Leadfeeder.
  `alter table pageviews add column if not exists net_name text`,
  // Qui a identifié la visite en premier (radar | leadfeeder) et quand : badge sur les cartes.
  `alter table pageviews add column if not exists found_by text`,
  `alter table pageviews add column if not exists found_at timestamptz`,
  `create table if not exists settings (key text primary key, value text, updated_at timestamptz not null default now())`,
  // Colonne du tableau choisie à la main par un commercial (sinon : classement automatique).
  `create table if not exists visitor_stages (key text primary key, stage text not null, updated_at timestamptz not null default now())`,
  `create table if not exists ip_names (
    ip text primary key,
    company_id text not null,
    person text,
    source text not null,
    shared boolean not null default false,
    manual boolean not null default false,
    learned_at timestamptz not null default now()
  )`,
  `create table if not exists contacts (
    id bigserial primary key,
    company_id text not null references companies(id) on delete cascade,
    name text not null,
    jobtitle text not null default '',
    email text not null default '',
    phone text not null default '',
    linkedin text not null default '',
    notes text not null default '',
    hubspot_id text,
    created_at timestamptz not null default now()
  )`,
  `create index if not exists contacts_company on contacts (company_id)`,
  `create table if not exists activities (
    id bigserial primary key,
    company_id text not null references companies(id) on delete cascade,
    contact_id bigint references contacts(id) on delete set null,
    type text not null,
    body text not null default '',
    due_at timestamptz,
    done boolean not null default false,
    author text not null default '',
    created_at timestamptz not null default now()
  )`,
  `create index if not exists activities_company on activities (company_id, created_at desc)`,
];

export const ipRetentionDays = () => Math.max(1, Number(process.env.IP_RETENTION_DAYS) || 30);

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
      contacts: Number(r.n_contacts ?? 0),
      nextFollowUp: r.next_follow_up ? new Date(r.next_follow_up).toISOString() : null,
      siren: r.siren ?? null, headcount: r.headcount ?? null, hsOwner: r.hs_owner ?? null, hsLifecycle: r.hs_lifecycle ?? null,
      dirigeant: r.dirigeant ?? null, enrichedAt: r.enriched_at ? new Date(r.enriched_at).toISOString() : null,
    };
    c.score = computeScore(c);
    return c;
  };

  const listQuery = (where: string) => `
    select c.*, count(p.id) as pv,
      count(distinct coalesce(p.session_id, to_char(p.ts, 'YYYY-MM-DD'))) as sessions,
      count(p.id) filter (where p.path ~* $1) as key_pv,
      (select count(*) from contacts k where k.company_id = c.id) as n_contacts,
      (select min(a.due_at) from activities a where a.company_id = c.id and not a.done and a.due_at is not null) as next_follow_up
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
        `insert into pageviews (company_id, visitor_id, session_id, url, path, title, referrer, utm_source, utm_medium, utm_campaign, hubspotutk, ip, ts, device, ga_client_id, resolved_by, net_category, found_by, found_at, net_name)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,case when $18::text is null then null else $13::timestamptz end,$19)`,
        [idt.key, hit.visitorId, hit.sessionId, hit.url, hit.path, hit.title, hit.referrer,
         hit.utmSource, hit.utmMedium, hit.utmCampaign, hit.hubspotutk, hit.ip, hit.ts, hit.device, hit.gaClientId,
         idt.source, idt.category ?? null, idt.isIsp ? null : foundByOf(idt.source), netNameOf(idt)],
      );
      // Effacement des IP trop anciennes (une fois de temps en temps suffit).
      if (Math.random() < 0.05) {
        await sql.query(`update pageviews set ip = null where ip is not null and ts < now() - make_interval(days => $1)`, [ipRetentionDays()]);
      }
    },
    async listVisitors(since) {
      await migrate();
      const [rows, comps, ppl, ips, stg] = await Promise.all([
        sql.query(`select company_id, visitor_id, session_id, ip, device, path, url, referrer, utm_source, utm_campaign, ts, found_by, found_at, resolved_by, net_category, net_name
                   from pageviews where ts > coalesce($1::timestamptz, now() - interval '90 days') order by ts desc limit 20000`,
                  [since ? since.toISOString() : null]),
        sql.query(`select id, name, is_isp, city, domain, status, hubspot_id, hs_owner, hs_lifecycle, headcount, dirigeant from companies`),
        sql.query(`select id, company_id, name, phone, email, jobtitle, notes from contacts order by created_at`),
        sql.query(`select ip, person, source, manual from ip_names where not shared`),
        sql.query(`select key, stage from visitor_stages where stage <> 'auto'`),
      ]);
      const raw: VisitRaw[] = rows.map((r) => ({
        companyId: r.company_id, visitorId: r.visitor_id, sessionId: r.session_id, ip: r.ip, device: r.device, path: r.path, url: r.url,
        referrer: r.referrer, utmSource: r.utm_source, utmCampaign: r.utm_campaign, ts: new Date(r.ts).toISOString(),
        foundBy: r.found_by, foundAt: r.found_at ? new Date(r.found_at).toISOString() : null,
        resolvedBy: r.resolved_by, netCategory: r.net_category, netName: r.net_name,
      }));
      const people = new Map<string, VisitorRow["people"]>();
      for (const k of ppl) {
        (people.get(k.company_id) ?? people.set(k.company_id, []).get(k.company_id)!)
          .push({ id: String(k.id), name: k.name, phone: k.phone, email: k.email, jobtitle: k.jobtitle, notes: k.notes ?? "" });
      }
      return buildVisitors(raw, new Map(comps.map((c) => [c.id, {
        name: c.name, isIsp: c.is_isp, city: c.city, domain: c.domain, status: c.status, hubspotId: c.hubspot_id,
        hsOwner: c.hs_owner, hsLifecycle: c.hs_lifecycle, headcount: c.headcount, dirigeant: c.dirigeant,
      }])), people, new Map(ips.map((r) => [r.ip, { person: r.person, source: r.source, manual: r.manual }])),
      new Map(stg.map((r) => [r.key, r.stage as Stage])));
    },
    async claimDigest(day) {
      await migrate();
      const rows = await sql.query(`insert into digests (day) values ($1) on conflict do nothing returning day`, [day]);
      return rows.length > 0;
    },
    async releaseDigest(day) {
      await sql.query(`delete from digests where day = $1`, [day]);
    },
    async knownCompanyFor(visitorId, hubspotutk, ip) {
      if (!visitorId && !hubspotutk && !ip) return null;
      await migrate();
      // Même navigateur (cookie), même cookie HubSpot, ou même IP fixe dans les 7 derniers jours.
      const [r] = await sql.query(
        `select c.* from pageviews p join companies c on c.id = p.company_id
         where not c.is_isp and ((p.visitor_id is not null and p.visitor_id = $1) or (p.hubspotutk is not null and p.hubspotutk = $2)
           or ($3::text is not null and p.ip = $3 and p.ts > now() - interval '7 days'))
         order by p.ts desc limit 1`, [visitorId, hubspotutk, ip ?? null]);
      return r ? { key: r.id, name: r.name, domain: r.domain, network: r.network, country: r.country, isIsp: false, source: "historique" } : null;
    },
    async reattribute(companyId, visitorId, hubspotutk, ip, by = "radar") {
      if (!visitorId && !hubspotutk && !ip) return 0;
      await migrate();
      const rows = await sql.query(
        `update pageviews p set company_id = $1, found_by = $6, found_at = now() from companies c
         where c.id = p.company_id and c.is_isp and p.company_id <> $1
           and ((p.visitor_id is not null and p.visitor_id = $2) or (p.hubspotutk is not null and p.hubspotutk = $3)
             or ($4::text is not null and p.ip = $4 and p.ts > now() - interval '7 days' and coalesce(c.network, '') !~* $5))
         returning p.id`, [companyId, visitorId, hubspotutk, ip ?? null, SHARED_IP_NETWORK.source, by]);
      if (rows.length) {
        await sql.query(`update companies set first_seen = least(first_seen, (select min(ts) from pageviews where company_id = $1)) where id = $1`, [companyId]);
      }
      return rows.length;
    },
    async learnIp(ip, companyId, source, person, manual = false) {
      await migrate();
      if (manual) {
        await sql.query(
          `insert into ip_names (ip, company_id, person, source, manual) values ($1,$2,$3,$4,true)
           on conflict (ip) do update set company_id = excluded.company_id, person = excluded.person, source = excluded.source,
             shared = false, manual = true, learned_at = now()`, [ip, companyId, person, source]);
        return;
      }
      await sql.query(
        `insert into ip_names (ip, company_id, person, source) values ($1,$2,$3,$4)
         on conflict (ip) do update set
           shared = ip_names.shared or ip_names.company_id <> excluded.company_id,
           person = case when ip_names.company_id = excluded.company_id then coalesce(excluded.person, ip_names.person) else ip_names.person end,
           source = case when ip_names.company_id = excluded.company_id then excluded.source else ip_names.source end,
           learned_at = now()
         where not ip_names.manual`, [ip, companyId, person, source]);
    },
    async companyForIp(ip) {
      await migrate();
      const [r] = await sql.query(
        `select c.*, n.source as learned_from from ip_names n join companies c on c.id = n.company_id
         where n.ip = $1 and not n.shared and not c.is_isp and (n.manual or n.learned_at > now() - make_interval(days => $2))`, [ip, IP_MEMORY_DAYS]);
      if (r) await sql.query(`update ip_names set learned_at = now() where ip = $1`, [ip]); // elle revient : 90 jours de plus
      return r ? { key: r.id, name: r.name, domain: r.domain, network: r.network, country: r.country, isIsp: false,
        source: r.learned_from === "Leadfeeder" ? "IP apprise (Leadfeeder)" : "IP apprise" } : null;
    },
    async reattributeIp(companyId, ip, days, by = "radar") {
      await migrate();
      const rows = await sql.query(
        `update pageviews p set company_id = $1, found_by = $4, found_at = now() from companies c
         where c.id = p.company_id and c.is_isp and p.ip = $2 and ($3::int is null or p.ts > now() - make_interval(days => $3::int))
         returning p.id`, [companyId, ip, days, by]);
      if (rows.length) {
        await sql.query(`update companies set first_seen = least(first_seen, (select min(ts) from pageviews where company_id = $1)),
          last_seen = greatest(last_seen, (select max(ts) from pageviews where company_id = $1)) where id = $1`, [companyId]);
      }
      return rows.length;
    },
    async claimVisit(companyId, visitorId, ip, how) {
      if (!visitorId && !ip) return 0;
      await migrate();
      const rows = await sql.query(
        `update pageviews set company_id = $1, found_by = 'radar', found_at = now(), resolved_by = $4
         where company_id <> $1 and ((visitor_id is not null and visitor_id = $2)
           or ($3::text is not null and ip = $3 and ts > now() - interval '30 minutes'))
         returning id`, [companyId, visitorId, ip, how]);
      await sql.query(`update pageviews set resolved_by = $3 where company_id = $1 and visitor_id is not null and visitor_id = $2`, [companyId, visitorId, how]);
      await sql.query(`update companies set first_seen = least(first_seen, coalesce((select min(ts) from pageviews where company_id = $1), first_seen)),
        last_seen = greatest(last_seen, coalesce((select max(ts) from pageviews where company_id = $1), last_seen)) where id = $1`, [companyId]);
      return rows.length;
    },
    async ensureCompany(idt) {
      await migrate();
      await sql.query(
        `insert into companies (id, name, domain, network, country, city, is_isp, first_seen, last_seen)
         values ($1,$2,$3,$4,$5,null,$6,now(),now()) on conflict (id) do nothing`,
        [idt.key, idt.name, idt.domain, idt.network, idt.country, idt.isIsp]);
    },
    async findVisitMatches({ gaIds, from, to, landingPath }) {
      await migrate();
      const rows = await sql.query(
        `select distinct p.visitor_id, p.ip, p.device, (p.ga_client_id = any($1::text[])) as by_ga
         from pageviews p join companies c on c.id = p.company_id
         where c.is_isp and (p.ga_client_id = any($1::text[])
           or ($4::text is not null and p.path = $4 and p.ts between $2 and $3))`,
        [gaIds, from.toISOString(), to.toISOString(), landingPath]);
      return rows.map((r) => ({ visitorId: r.visitor_id, ip: r.ip, byGa: !!r.by_ga, device: r.device }));
    },
    async getSetting(key) {
      await migrate();
      const [r] = await sql.query(`select value from settings where key = $1`, [key]);
      return r?.value ?? null;
    },
    async setSetting(key, value) {
      await migrate();
      await sql.query(`insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()`, [key, value]);
    },
    async setVisitorStage(key, stage) {
      await migrate();
      if (stage) {
        await sql.query(`insert into visitor_stages (key, stage) values ($1, $2)
          on conflict (key) do update set stage = excluded.stage, updated_at = now()`, [key, stage]);
      } else {
        // Retour au classement automatique : on garde la ligne, marquée « auto ».
        await sql.query(`update visitor_stages set stage = 'auto', updated_at = now() where key = $1`, [key]);
      }
    },
    async getVisitorStage(key) {
      await migrate();
      const [r] = await sql.query(`select stage from visitor_stages where key = $1 and stage <> 'auto'`, [key]);
      return (r?.stage as Stage) ?? null;
    },
    async contactByEmail(email) {
      await migrate();
      const [r] = await sql.query(`select * from contacts where lower(email) = lower($1) order by created_at limit 1`, [email]);
      return r ? toContact(r) : null;
    },
    async needsEnrichment(id) {
      await migrate();
      const [r] = await sql.query(`select 1 from companies where id = $1 and not is_isp and enriched_at is null`, [id]);
      return !!r;
    },
    async enrichCompany(id, e, complete = true) {
      await migrate();
      await sql.query(
        `update companies set enriched_at = case when $8 then now() else enriched_at end,
           hubspot_id = coalesce(hubspot_id, $2), hs_owner = coalesce($3, hs_owner), hs_lifecycle = coalesce($4, hs_lifecycle),
           siren = coalesce($5, siren), headcount = coalesce($6, headcount), dirigeant = coalesce($7, dirigeant)
         where id = $1`,
        [id, e.hubspotId ?? null, e.hsOwner ?? null, e.hsLifecycle ?? null, e.siren ?? null, e.headcount ?? null, e.dirigeant ?? null, complete]);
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
          hubspotutk: p.hubspotutk, ip: p.ip ?? null, ts: new Date(p.ts).toISOString(),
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

    async listContacts(companyId) {
      await migrate();
      const rows = await sql.query(`select * from contacts where company_id = $1 order by created_at`, [companyId]);
      return rows.map(toContact);
    },
    async createContact(companyId, c) {
      await migrate();
      const [r] = await sql.query(
        `insert into contacts (company_id, name, jobtitle, email, phone, linkedin, notes, hubspot_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
        [companyId, c.name, c.jobtitle ?? "", c.email ?? "", c.phone ?? "", c.linkedin ?? "", c.notes ?? "", c.hubspotId ?? null],
      );
      return toContact(r);
    },
    async updateContact(id, c) {
      await migrate();
      const cols: Record<keyof ContactInput, string> = {
        name: "name", jobtitle: "jobtitle", email: "email", phone: "phone", linkedin: "linkedin", notes: "notes", hubspotId: "hubspot_id",
      };
      const keys = (Object.keys(c) as (keyof ContactInput)[]).filter((k) => !(k === "name" && !c.name));
      if (keys.length) {
        await sql.query(`update contacts set ${keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(", ")} where id = $1`,
          [id, ...keys.map((k) => c[k])]);
      }
      const rows = await sql.query(`select * from contacts where id = $1`, [id]);
      return rows[0] ? toContact(rows[0]) : null;
    },
    async deleteContact(id) {
      await migrate();
      const rows = await sql.query(`delete from contacts where id = $1 returning id`, [id]);
      return rows.length > 0;
    },
    async listActivities(companyId) {
      await migrate();
      const rows = await sql.query(
        `select a.*, k.name as contact_name from activities a left join contacts k on k.id = a.contact_id
         where a.company_id = $1 order by coalesce(a.due_at, a.created_at) desc limit 500`, [companyId]);
      return rows.map(toActivity);
    },
    async createActivity(companyId, a) {
      await migrate();
      // Le contact doit appartenir à la même entreprise
      const [r] = await sql.query(
        `insert into activities (company_id, contact_id, type, body, due_at, author)
         values ($1, (select id from contacts where id::text = $2 and company_id = $1), $3, $4, $5, $6) returning id`,
        [companyId, a.contactId ?? "", a.type, a.body, a.dueAt, a.author],
      );
      return (await getActivity(String(r.id)))!;
    },
    async updateActivity(id, { done }) {
      await migrate();
      if (typeof done === "boolean") await sql.query(`update activities set done = $2 where id = $1`, [id, done]);
      return getActivity(id);
    },
    async deleteActivity(id) {
      await migrate();
      const rows = await sql.query(`delete from activities where id = $1 returning id`, [id]);
      return rows.length > 0;
    },
  };

  async function getActivity(id: string): Promise<Activity | null> {
    const rows = await sql.query(
      `select a.*, k.name as contact_name from activities a left join contacts k on k.id = a.contact_id where a.id = $1`, [id]);
    return rows[0] ? toActivity(rows[0]) : null;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toContact(r: any): Contact {
  return {
    id: String(r.id), companyId: r.company_id, name: r.name, jobtitle: r.jobtitle, email: r.email, phone: r.phone,
    linkedin: r.linkedin, notes: r.notes, hubspotId: r.hubspot_id, createdAt: new Date(r.created_at).toISOString(),
  };
}
function toActivity(r: any): Activity {
  return {
    id: String(r.id), companyId: r.company_id, contactId: r.contact_id ? String(r.contact_id) : null,
    contactName: r.contact_name ?? null, type: r.type, body: r.body,
    dueAt: r.due_at ? new Date(r.due_at).toISOString() : null, done: r.done, author: r.author,
    createdAt: new Date(r.created_at).toISOString(),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* ------------------------------------------------------------------ */
/* Mémoire (démo)                                                      */
/* ------------------------------------------------------------------ */

type MemCompany = Omit<CompanyRow, "pageviews" | "sessions" | "keyPageviews" | "score" | "contacts" | "nextFollowUp">;
interface MemPv extends PageviewRow { companyId: string; sessionId: string | null; foundBy?: FoundBy | null; foundAt?: string | null; resolvedBy?: string | null; netCategory?: string | null; netName?: string | null }

function memoryStore(): Store {
  const companies = new Map<string, MemCompany>();
  const pvs: MemPv[] = [];
  const contacts: Contact[] = [];
  const activities: Omit<Activity, "contactName">[] = [];
  const digests = new Set<string>();
  const settings = new Map<string, string>();
  const stages = new Map<string, Stage>();
  const ipNames = new Map<string, { companyId: string; person: string | null; source: string; shared: boolean; manual: boolean; at: number }>();
  let nextId = 1;
  seed(companies, pvs, contacts, activities);
  const withName = (a: Omit<Activity, "contactName">): Activity => ({
    ...a, contactName: contacts.find((c) => c.id === a.contactId)?.name ?? null,
  });

  const build = (c: MemCompany): CompanyRow => {
    const mine = pvs.filter((p) => p.companyId === c.id);
    const re = keyPagesRegex();
    const row = {
      ...c,
      pageviews: mine.length,
      sessions: new Set(mine.map((p) => sessionKey(p.sessionId, p.ts))).size,
      keyPageviews: mine.filter((p) => re.test(p.path)).length,
      score: 0,
      contacts: contacts.filter((k) => k.companyId === c.id).length,
      nextFollowUp: activities
        .filter((a) => a.companyId === c.id && !a.done && a.dueAt)
        .map((a) => a.dueAt!)
        .sort()[0] ?? null,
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
          status: "nouveau", owner: "", notes: "", hubspotId: null, firstSeen: ts, lastSeen: ts, siren: null, headcount: null, hsOwner: null, hsLifecycle: null, dirigeant: null, enrichedAt: null,
        });
      }
      pvs.push({
        id: String(pvs.length + 1), companyId: idt.key, sessionId: hit.sessionId, url: hit.url, path: hit.path,
        title: hit.title, referrer: hit.referrer, visitorId: hit.visitorId, utmSource: hit.utmSource,
        utmCampaign: hit.utmCampaign, hubspotutk: hit.hubspotutk, ip: hit.ip, device: hit.device, gaClientId: hit.gaClientId, ts,
        foundBy: idt.isIsp ? null : foundByOf(idt.source), foundAt: idt.isIsp ? null : ts,
        resolvedBy: idt.source, netCategory: idt.category ?? null, netName: netNameOf(idt),
      });
    },
    async claimDigest(day) {
      if (digests.has(day)) return false;
      digests.add(day);
      return true;
    },
    async releaseDigest(day) {
      digests.delete(day);
    },
    async listVisitors(since) {
      const people = new Map<string, VisitorRow["people"]>();
      for (const k of contacts) {
        (people.get(k.companyId) ?? people.set(k.companyId, []).get(k.companyId)!)
          .push({ id: k.id, name: k.name, phone: k.phone, email: k.email, jobtitle: k.jobtitle, notes: k.notes });
      }
      return buildVisitors(
        pvs.filter((p) => !since || p.ts >= since.toISOString()).map((p) => ({ ...p, utmSource: p.utmSource, utmCampaign: p.utmCampaign, ip: p.ip ?? null })),
        new Map([...companies.values()].map((c) => [c.id, {
          name: c.name, isIsp: c.isIsp, city: c.city, domain: c.domain, status: c.status, hubspotId: c.hubspotId,
          hsOwner: c.hsOwner, hsLifecycle: c.hsLifecycle, headcount: c.headcount, dirigeant: c.dirigeant,
        }])),
        people,
        new Map([...ipNames].filter(([, n]) => !n.shared).map(([ip, n]) => [ip, { person: n.person, source: n.source, manual: n.manual }])),
        stages,
      );
    },
    async learnIp(ip, companyId, source, person, manual = false) {
      const cur = ipNames.get(ip);
      if (manual || !cur) { ipNames.set(ip, { companyId, person, source, shared: false, manual, at: Date.now() }); return; }
      if (cur.manual) return;
      if (cur.companyId !== companyId) cur.shared = true;
      else { cur.person = person ?? cur.person; cur.source = source; }
      cur.at = Date.now();
    },
    async companyForIp(ip) {
      const n = ipNames.get(ip);
      const c = n && !n.shared && (n.manual || Date.now() - n.at < IP_MEMORY_DAYS * 86_400_000) ? companies.get(n.companyId) : undefined;
      if (n && c && !c.isIsp) n.at = Date.now(); // elle revient : 90 jours de plus
      return c && !c.isIsp ? { key: c.id, name: c.name, domain: c.domain, network: c.network, country: c.country, isIsp: false, source: "IP apprise" } : null;
    },
    async reattributeIp(companyId, ip, days, by = "radar") {
      let n = 0;
      const since = days === null ? 0 : Date.now() - days * 86_400_000;
      for (const p of pvs) {
        if (p.ip === ip && p.companyId !== companyId && companies.get(p.companyId)?.isIsp && new Date(p.ts).getTime() > since) {
          p.companyId = companyId; p.foundBy = by; p.foundAt = new Date().toISOString(); n++;
        }
      }
      const c = companies.get(companyId);
      for (const p of pvs) if (c && p.companyId === companyId) {
        if (p.ts < c.firstSeen) c.firstSeen = p.ts;
        if (p.ts > c.lastSeen) c.lastSeen = p.ts;
      }
      return n;
    },
    async ensureCompany(idt) {
      if (companies.has(idt.key)) return;
      const ts = new Date().toISOString();
      companies.set(idt.key, {
        id: idt.key, name: idt.name, domain: idt.domain, network: idt.network, country: idt.country, city: null,
        isIsp: idt.isIsp, status: "nouveau", owner: "", notes: "", hubspotId: null, firstSeen: ts, lastSeen: ts,
        siren: null, headcount: null, hsOwner: null, hsLifecycle: null, dirigeant: null, enrichedAt: null,
      });
    },
    async findVisitMatches({ gaIds, from, to, landingPath }) {
      const out = new Map<string, { visitorId: string | null; ip: string | null; byGa: boolean; device?: string | null }>();
      for (const p of pvs) {
        if (!companies.get(p.companyId)?.isIsp) continue;
        const byGa = !!p.gaClientId && gaIds.includes(p.gaClientId);
        const t = new Date(p.ts).getTime();
        if (byGa || (!!landingPath && p.path === landingPath && t >= from.getTime() && t <= to.getTime())) {
          out.set(`${p.visitorId}|${p.ip}`, { visitorId: p.visitorId ?? null, ip: p.ip ?? null, byGa, device: p.device });
        }
      }
      return [...out.values()];
    },
    async getSetting(key) {
      return settings.get(key) ?? null;
    },
    async setSetting(key, value) {
      settings.set(key, value);
    },
    async setVisitorStage(key, stage) {
      if (stage) stages.set(key, stage); else stages.delete(key);
    },
    async getVisitorStage(key) {
      return stages.get(key) ?? null;
    },
    async contactByEmail(email) {
      return contacts.find((c) => c.email.toLowerCase() === email.toLowerCase()) ?? null;
    },
    async needsEnrichment(id) {
      const c = companies.get(id);
      return !!c && !c.isIsp && !c.enrichedAt;
    },
    async enrichCompany(id, e, complete = true) {
      const c = companies.get(id);
      if (!c) return;
      if (complete) c.enrichedAt = new Date().toISOString();
      c.hubspotId ??= e.hubspotId ?? null;
      c.hsOwner = e.hsOwner ?? c.hsOwner; c.hsLifecycle = e.hsLifecycle ?? c.hsLifecycle;
      c.siren = e.siren ?? c.siren; c.headcount = e.headcount ?? c.headcount; c.dirigeant = e.dirigeant ?? c.dirigeant;
    },
    async knownCompanyFor(visitorId, hubspotutk, ip) {
      const recent = Date.now() - 7 * 86_400_000;
      const match = (p: MemPv) => (!!visitorId && p.visitorId === visitorId) || (!!hubspotutk && p.hubspotutk === hubspotutk)
        || (!!ip && p.ip === ip && new Date(p.ts).getTime() > recent);
      const p = [...pvs].reverse().find((x) => match(x) && !companies.get(x.companyId)?.isIsp);
      const c = p && companies.get(p.companyId);
      return c ? { key: c.id, name: c.name, domain: c.domain, network: c.network, country: c.country, isIsp: false, source: "historique" } : null;
    },
    async claimVisit(companyId, visitorId, ip, how) {
      let n = 0;
      const recent = Date.now() - 30 * 60_000;
      for (const p of pvs) {
        const same = (!!visitorId && p.visitorId === visitorId) || (!!ip && p.ip === ip && new Date(p.ts).getTime() > recent);
        if (!same) continue;
        if (p.companyId !== companyId) n++;
        p.companyId = companyId; p.foundBy = "radar"; p.foundAt = new Date().toISOString(); p.resolvedBy = how;
      }
      return n;
    },
    async reattribute(companyId, visitorId, hubspotutk, ip, by = "radar") {
      let n = 0;
      const recent = Date.now() - 7 * 86_400_000;
      for (const p of pvs) {
        const from = companies.get(p.companyId);
        const same = (!!visitorId && p.visitorId === visitorId) || (!!hubspotutk && p.hubspotutk === hubspotutk)
          || (!!ip && p.ip === ip && new Date(p.ts).getTime() > recent && !SHARED_IP_NETWORK.test(from?.network ?? ""));
        if (same && p.companyId !== companyId && companies.get(p.companyId)?.isIsp) {
          p.companyId = companyId; p.foundBy = by; p.foundAt = new Date().toISOString(); n++;
        }
      }
      return n;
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

    async listContacts(companyId) {
      return contacts.filter((c) => c.companyId === companyId);
    },
    async createContact(companyId, c) {
      const contact: Contact = {
        id: `m${nextId++}`, companyId, name: c.name, jobtitle: c.jobtitle ?? "", email: c.email ?? "", phone: c.phone ?? "",
        linkedin: c.linkedin ?? "", notes: c.notes ?? "", hubspotId: c.hubspotId ?? null, createdAt: new Date().toISOString(),
      };
      contacts.push(contact);
      return contact;
    },
    async updateContact(id, c) {
      const contact = contacts.find((x) => x.id === id);
      if (!contact) return null;
      Object.assign(contact, Object.fromEntries(Object.entries(c).filter(([k, v]) => !(k === "name" && !v))));
      return contact;
    },
    async deleteContact(id) {
      const i = contacts.findIndex((x) => x.id === id);
      if (i < 0) return false;
      contacts.splice(i, 1);
      for (const a of activities) if (a.contactId === id) a.contactId = null;
      return true;
    },
    async listActivities(companyId) {
      return activities
        .filter((a) => a.companyId === companyId)
        .map(withName)
        .sort((a, b) => (b.dueAt ?? b.createdAt).localeCompare(a.dueAt ?? a.createdAt));
    },
    async createActivity(companyId, a) {
      const contactOk = contacts.some((c) => c.id === a.contactId && c.companyId === companyId);
      const act = {
        id: `a${nextId++}`, companyId, contactId: contactOk ? a.contactId : null, type: a.type, body: a.body,
        dueAt: a.dueAt, done: false, author: a.author, createdAt: new Date().toISOString(),
      };
      activities.push(act);
      return withName(act);
    },
    async updateActivity(id, { done }) {
      const a = activities.find((x) => x.id === id);
      if (!a) return null;
      if (typeof done === "boolean") a.done = done;
      return withName(a);
    },
    async deleteActivity(id) {
      const i = activities.findIndex((x) => x.id === id);
      if (i < 0) return false;
      activities.splice(i, 1);
      return true;
    },
  };
}

/** Données fictives pour la démo. */
function seed(
  companies: Map<string, MemCompany>, pvs: MemPv[], contacts: Contact[], activities: Omit<Activity, "contactName">[],
) {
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
    const id = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const times = views.map((v) => new Date(now - v[2] * h).toISOString()).sort();
    companies.set(id, {
      id, name, domain, network, country: "FR", city, isIsp, status,
      owner: status === "contacte" || status === "en_recherche" ? "Thomas" : "",
      notes: status === "en_recherche" ? "Cherche 15-20 postes pour mars, budget à confirmer." : "",
      hubspotId: id === "cabinet-vasseur-avocats" ? "9002" : null, firstSeen: times[0], lastSeen: times[times.length - 1], siren: null, headcount: null, hsOwner: null, hsLifecycle: null, dirigeant: null, enrichedAt: null,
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
  const day = 24 * h;
  contacts.push({
    id: "d1", companyId: "meridia-software", name: "Claire Martin", jobtitle: "Office manager",
    email: "claire.martin@meridia.example", phone: "01 23 45 67 89", linkedin: "", notes: "Décide avec le DAF.",
    hubspotId: "501", createdAt: new Date(now - 5 * day).toISOString(),
  });
  activities.push(
    { id: "da1", companyId: "meridia-software", contactId: "d1", type: "appel", body: "Premier appel : 15-20 postes, Paris 2e ou 9e, arrivée en mars.",
      dueAt: null, done: false, author: "Thomas", createdAt: new Date(now - 2 * day).toISOString() },
    { id: "da2", companyId: "meridia-software", contactId: "d1", type: "rdv", body: "Visite de l'espace Paris 2",
      dueAt: new Date(now + 2 * day).toISOString(), done: false, author: "Thomas", createdAt: new Date(now - 2 * day).toISOString() },
    { id: "da3", companyId: "groupe-helios-ingenierie", contactId: null, type: "appel", body: "Appeler l'accueil pour trouver l'office manager",
      dueAt: new Date(now - 1 * day).toISOString(), done: false, author: "", createdAt: new Date(now - 3 * day).toISOString() },
  );
}

/* ------------------------------------------------------------------ */

const g = globalThis as unknown as { __radarStore?: Store };
export function getStore(): Store {
  if (!g.__radarStore) {
    g.__radarStore = process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : memoryStore();
  }
  return g.__radarStore;
}

/** Niveau de preuve d'une entreprise : le meilleur parmi ses visiteurs des 90 derniers jours. */
export async function companyProof(companyId: string): Promise<{ proof: Proof; why: string }> {
  const rows = (await getStore().listVisitors()).filter((v) => v.companyId === companyId && v.proof);
  const pick = rows.find((v) => v.proof === "certain") ?? rows.find((v) => v.proof === "a_verifier") ?? rows[0];
  return pick ? { proof: pick.proof!, why: pick.proofWhy } : { proof: "probable", why: "Aucune visite récente pour confirmer cette entreprise." };
}
