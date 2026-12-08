import { STATUSES, type CompanyRow } from "./types";

/**
 * Lien avec HubSpot (API CRM v3), via le jeton d'une application privée (HUBSPOT_TOKEN).
 *
 * Sans jeton :
 *  - en mode démo, un faux HubSpot en mémoire permet de voir l'interface ;
 *  - avec une vraie base, les fonctions HubSpot sont simplement désactivées.
 */

export interface HsCompany {
  id: string;
  name: string;
  domain: string | null;
  city: string | null;
  lifecycle: string | null; // valeur interne (lead, customer…)
  lifecycleLabel: string | null;
  ownerId: string | null;
  ownerName: string | null;
  deals: number;
  lastContacted: string | null;
  url: string;
}

export interface HsContact {
  id: string;
  name: string;
  email: string | null;
  jobtitle: string | null;
  phone: string | null;
  url: string;
}

export interface RadarProps {
  score: number;
  status: string;
  visits: number;
  pageviews: number;
  keyPageviews: number;
  lastSeen: string;
  link: string;
}

export interface HubSpotApi {
  mode: "live" | "mock";
  searchCompanies(domain: string | null, name: string): Promise<HsCompany[]>;
  getCompany(id: string): Promise<HsCompany | null>;
  createCompany(input: { name: string; domain: string | null; city: string | null; country: string | null }): Promise<HsCompany>;
  updateRadar(items: { id: string; props: RadarProps }[]): Promise<void>;
  companyContacts(id: string): Promise<HsContact[]>;
  addNote(companyId: string, text: string): Promise<void>;
  contactByUtk(utk: string): Promise<HsContact | null>;
}

export class HubSpotError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const LIFECYCLE_FR: Record<string, string> = {
  subscriber: "Abonné",
  lead: "Lead",
  marketingqualifiedlead: "Lead qualifié marketing",
  salesqualifiedlead: "Lead qualifié commercial",
  opportunity: "Opportunité",
  customer: "Client",
  evangelist: "Ambassadeur",
  other: "Autre",
};
export const lifecycleLabel = (v: string | null) => (v ? LIFECYCLE_FR[v] ?? v : null);

const portal = () => process.env.NEXT_PUBLIC_HUBSPOT_PORTAL_ID || "";
const companyUrl = (id: string) => `https://app.hubspot.com/contacts/${portal()}/company/${id}`;
const contactUrl = (id: string) => `https://app.hubspot.com/contacts/${portal()}/contact/${id}`;

export function radarPropsFor(c: CompanyRow, appUrl: string): RadarProps {
  return {
    score: c.score,
    status: c.status,
    visits: c.sessions,
    pageviews: c.pageviews,
    keyPageviews: c.keyPageviews,
    lastSeen: c.lastSeen,
    link: `${appUrl.replace(/\/$/, "")}/?c=${encodeURIComponent(c.id)}`,
  };
}

function toHsProperties(p: RadarProps): Record<string, string> {
  return {
    radar_score: String(p.score),
    radar_statut: p.status,
    radar_visites: String(p.visits),
    radar_pages_vues: String(p.pageviews),
    radar_pages_cles: String(p.keyPageviews),
    radar_derniere_visite: new Date(p.lastSeen).toISOString(),
    radar_lien: p.link,
  };
}

/* ------------------------------------------------------------------ */
/* Vrai HubSpot                                                        */
/* ------------------------------------------------------------------ */

const COMPANY_PROPS = ["name", "domain", "city", "lifecyclestage", "hubspot_owner_id", "num_associated_deals", "notes_last_contacted"];

function liveApi(token: string): HubSpotApi {
  async function hs<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`https://api.hubapi.com${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers || {}) },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new HubSpotError(res.status, (body as { message?: string }).message || `HubSpot ${res.status}`);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  const owners = new Map<string, string | null>();
  async function ownerName(id: string | null): Promise<string | null> {
    if (!id) return null;
    if (!owners.has(id)) {
      try {
        const o = await hs<{ firstName?: string; lastName?: string; email?: string }>(`/crm/v3/owners/${id}`);
        owners.set(id, [o.firstName, o.lastName].filter(Boolean).join(" ") || o.email || null);
      } catch {
        owners.set(id, null);
      }
    }
    return owners.get(id)!;
  }

  type Obj = { id: string; properties: Record<string, string | null> };
  async function toCompany(o: Obj): Promise<HsCompany> {
    const p = o.properties;
    return {
      id: o.id,
      name: p.name || "(sans nom)",
      domain: p.domain || null,
      city: p.city || null,
      lifecycle: p.lifecyclestage || null,
      lifecycleLabel: lifecycleLabel(p.lifecyclestage || null),
      ownerId: p.hubspot_owner_id || null,
      ownerName: await ownerName(p.hubspot_owner_id || null),
      deals: Number(p.num_associated_deals || 0),
      lastContacted: p.notes_last_contacted || null,
      url: companyUrl(o.id),
    };
  }

  // Création des champs "Radar" sur les entreprises, une seule fois.
  let setup: Promise<void> | null = null;
  const ensureProperties = () =>
    (setup ??= (async () => {
      try {
        await hs(`/crm/v3/properties/companies/radar_lien`);
        return; // déjà en place
      } catch (e) {
        if (!(e instanceof HubSpotError && e.status === 404)) throw e;
      }
      const ignoreConflict = (e: unknown) => {
        if (!(e instanceof HubSpotError && e.status === 409)) throw e;
      };
      await hs(`/crm/v3/properties/companies/groups`, {
        method: "POST",
        body: JSON.stringify({ name: "radar_prospects", label: "Radar prospects", displayOrder: -1 }),
      }).catch(ignoreConflict);
      const defs = [
        { name: "radar_score", label: "Radar - Score", type: "number", fieldType: "number" },
        {
          name: "radar_statut", label: "Radar - Statut", type: "enumeration", fieldType: "select",
          options: STATUSES.map((s, i) => ({ value: s.id, label: s.label, displayOrder: i })),
        },
        { name: "radar_visites", label: "Radar - Visites", type: "number", fieldType: "number" },
        { name: "radar_pages_vues", label: "Radar - Pages vues", type: "number", fieldType: "number" },
        { name: "radar_pages_cles", label: "Radar - Pages clés vues", type: "number", fieldType: "number" },
        { name: "radar_derniere_visite", label: "Radar - Dernière visite", type: "datetime", fieldType: "date" },
        { name: "radar_lien", label: "Radar - Fiche", type: "string", fieldType: "text" },
      ];
      for (const d of defs) {
        await hs(`/crm/v3/properties/companies`, {
          method: "POST",
          body: JSON.stringify({ ...d, groupName: "radar_prospects", description: "Rempli automatiquement par Radar prospects" }),
        }).catch(ignoreConflict);
      }
    })().catch((e) => {
      setup = null; // on retentera au prochain appel
      throw e;
    }));

  return {
    mode: "live",

    async searchCompanies(domain, name) {
      const filterGroups = [];
      if (domain) filterGroups.push({ filters: [{ propertyName: "domain", operator: "EQ", value: domain.replace(/^www\./, "") }] });
      const word = name
        .split(/[\s\-–,.()]+/)
        .filter((w) => w.length > 3 && !/^(groupe|group|cabinet|société|societe|france|conseil)$/i.test(w))
        .sort((a, b) => b.length - a.length)[0];
      if (word) filterGroups.push({ filters: [{ propertyName: "name", operator: "CONTAINS_TOKEN", value: `*${word}*` }] });
      if (!filterGroups.length) return [];
      const res = await hs<{ results: Obj[] }>(`/crm/v3/objects/companies/search`, {
        method: "POST",
        body: JSON.stringify({ filterGroups, properties: COMPANY_PROPS, limit: 5 }),
      });
      const list = await Promise.all(res.results.map(toCompany));
      // Correspondance exacte sur le domaine en premier
      return list.sort((a, b) => Number(b.domain === domain) - Number(a.domain === domain));
    },

    async getCompany(id) {
      try {
        const o = await hs<Obj>(`/crm/v3/objects/companies/${id}?properties=${COMPANY_PROPS.join(",")}`);
        return toCompany(o);
      } catch (e) {
        if (e instanceof HubSpotError && e.status === 404) return null;
        throw e;
      }
    },

    async createCompany({ name, domain, city, country }) {
      const properties: Record<string, string> = { name };
      if (domain) properties.domain = domain;
      if (city) properties.city = city;
      if (country) properties.country = country;
      const o = await hs<Obj>(`/crm/v3/objects/companies`, { method: "POST", body: JSON.stringify({ properties }) });
      return (await this.getCompany(o.id)) ?? toCompany(o);
    },

    async updateRadar(items) {
      if (!items.length) return;
      await ensureProperties();
      for (let i = 0; i < items.length; i += 100) {
        await hs(`/crm/v3/objects/companies/batch/update`, {
          method: "POST",
          body: JSON.stringify({ inputs: items.slice(i, i + 100).map((x) => ({ id: x.id, properties: toHsProperties(x.props) })) }),
        });
      }
    },

    async companyContacts(id) {
      const assoc = await hs<{ results: { toObjectId: number | string }[] }>(
        `/crm/v4/objects/companies/${id}/associations/contacts?limit=20`,
      );
      if (!assoc.results.length) return [];
      const res = await hs<{ results: Obj[] }>(`/crm/v3/objects/contacts/batch/read`, {
        method: "POST",
        body: JSON.stringify({
          inputs: assoc.results.map((a) => ({ id: String(a.toObjectId) })),
          properties: ["firstname", "lastname", "email", "jobtitle", "phone", "mobilephone"],
        }),
      });
      return res.results.map((o) => ({
        id: o.id,
        name: [o.properties.firstname, o.properties.lastname].filter(Boolean).join(" ") || o.properties.email || "(sans nom)",
        email: o.properties.email || null,
        jobtitle: o.properties.jobtitle || null,
        phone: o.properties.phone || o.properties.mobilephone || null,
        url: contactUrl(o.id),
      }));
    },

    async addNote(companyId, text) {
      await hs(`/crm/v3/objects/notes`, {
        method: "POST",
        body: JSON.stringify({
          properties: { hs_timestamp: new Date().toISOString(), hs_note_body: text },
          // 190 = association standard note → entreprise
          associations: [{ to: { id: companyId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 190 }] }],
        }),
      });
    },

    // API historique de HubSpot (contacts v1) : retrouve un contact à partir du cookie hubspotutk.
    async contactByUtk(utk) {
      try {
        const r = await hs<{ vid?: number; properties?: Record<string, { value?: string }> }>(
          `/contacts/v1/contact/utk/${encodeURIComponent(utk)}/profile?property=firstname&property=lastname&property=email&property=jobtitle&property=phone`,
        );
        if (!r.vid) return null;
        const p = r.properties || {};
        const id = String(r.vid);
        return {
          id,
          name: [p.firstname?.value, p.lastname?.value].filter(Boolean).join(" ") || p.email?.value || "(sans nom)",
          email: p.email?.value || null,
          jobtitle: p.jobtitle?.value || null,
          phone: p.phone?.value || null,
          url: contactUrl(id),
        };
      } catch {
        return null; // visiteur inconnu de HubSpot (ou API indisponible)
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Faux HubSpot pour la démo                                           */
/* ------------------------------------------------------------------ */

function mockApi(): HubSpotApi {
  const companies = new Map<string, HsCompany>();
  const contacts = new Map<string, HsContact[]>();
  const add = (c: Omit<HsCompany, "url" | "lifecycleLabel">, people: Omit<HsContact, "url">[] = []) => {
    companies.set(c.id, { ...c, lifecycleLabel: lifecycleLabel(c.lifecycle), url: companyUrl(c.id) });
    contacts.set(c.id, people.map((p) => ({ ...p, url: contactUrl(p.id) })));
  };
  add({ id: "9001", name: "Meridia Software SAS", domain: "meridia.example", city: "Paris", lifecycle: "opportunity",
    ownerId: "1", ownerName: "Thomas Motti", deals: 1, lastContacted: new Date(Date.now() - 3 * 86400000).toISOString() }, [
    { id: "501", name: "Claire Martin", email: "claire.martin@meridia.example", jobtitle: "Office manager", phone: "01 23 45 67 89" },
    { id: "502", name: "Hugo Bernard", email: "hugo.bernard@meridia.example", jobtitle: "DAF", phone: null },
  ]);
  add({ id: "9002", name: "Vasseur & Associés Avocats", domain: "vasseur-avocats.example", city: "Paris", lifecycle: "customer",
    ownerId: "2", ownerName: "Cyril Benchimol", deals: 2, lastContacted: null }, [
    { id: "503", name: "Me Anne Vasseur", email: "a.vasseur@vasseur-avocats.example", jobtitle: "Associée", phone: null },
  ]);
  let next = 9100;

  return {
    mode: "mock",
    async searchCompanies(domain, name) {
      const n = name.toLowerCase();
      return [...companies.values()].filter(
        (c) => (domain && c.domain === domain) || n.split(/\s+/).some((w) => w.length > 3 && c.name.toLowerCase().includes(w)),
      );
    },
    async getCompany(id) {
      return companies.get(id) ?? null;
    },
    async createCompany({ name, domain, city }) {
      const id = String(next++);
      add({ id, name, domain, city, lifecycle: "lead", ownerId: null, ownerName: null, deals: 0, lastContacted: null });
      return companies.get(id)!;
    },
    async updateRadar() {},
    async companyContacts(id) {
      return contacts.get(id) ?? [];
    },
    async addNote() {},
    async contactByUtk(utk) {
      return utk === "demo-utk-claire" ? contacts.get("9001")![0] : null;
    },
  };
}

/* ------------------------------------------------------------------ */

const g = globalThis as unknown as { __radarHubspot?: HubSpotApi | null };
export function getHubSpot(demoStore: boolean): HubSpotApi | null {
  if (g.__radarHubspot === undefined) {
    const token = process.env.HUBSPOT_TOKEN;
    g.__radarHubspot = token ? liveApi(token) : demoStore ? mockApi() : null;
  }
  return g.__radarHubspot;
}
