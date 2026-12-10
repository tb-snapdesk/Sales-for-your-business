/**
 * Accès à HubSpot en LECTURE SEULE (API CRM v3), via le jeton d'une application privée (HUBSPOT_TOKEN).
 *
 * Règle : le Radar n'écrit jamais rien dans HubSpot. Tout ce qu'on crée ou modifie (statuts, notes,
 * commercial, lien avec une fiche HubSpot) est stocké uniquement dans la base du Radar.
 * Le verrou `assertReadOnly` refuse toute requête qui n'est pas une lecture.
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

export interface HubSpotApi {
  mode: "live" | "mock";
  searchCompanies(domain: string | null, name: string): Promise<HsCompany[]>;
  getCompany(id: string): Promise<HsCompany | null>;
  companyContacts(id: string): Promise<HsContact[]>;
  contactByUtk(utk: string): Promise<HsContact | null>;
  /** Entreprise HubSpot du contact reconnu par son cookie hubspotutk (lecture seule). */
  companyByUtk(utk: string): Promise<HsCompany | null>;
  /** Contact HubSpot ayant cet e-mail, et son entreprise (lecture seule). */
  contactByEmail(email: string): Promise<{ contact: HsContact; company: HsCompany | null } | null>;
  /** E-mail du contact HubSpot portant cet identifiant (lecture seule). */
  emailOfContact(id: string): Promise<string | null>;
}

export class HubSpotError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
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

/**
 * Verrou lecture seule. HubSpot utilise POST pour deux opérations de lecture (recherche et
 * lecture groupée) : ce sont les seuls POST autorisés. Tout le reste doit être un GET.
 */
const READ_ONLY_POSTS = new Set(["/crm/v3/objects/companies/search", "/crm/v3/objects/contacts/search", "/crm/v3/objects/contacts/batch/read"]);
export function assertReadOnly(method: string, path: string) {
  const m = method.toUpperCase();
  const route = path.split("?")[0];
  if (m === "GET") return;
  if (m === "POST" && READ_ONLY_POSTS.has(route)) return;
  throw new Error(`Écriture dans HubSpot interdite (${m} ${route}) : le Radar n'accède à HubSpot qu'en lecture.`);
}

/* ------------------------------------------------------------------ */
/* Vrai HubSpot                                                        */
/* ------------------------------------------------------------------ */

const COMPANY_PROPS = ["name", "domain", "city", "lifecyclestage", "hubspot_owner_id", "num_associated_deals", "notes_last_contacted"];

function liveApi(token: string): HubSpotApi {
  async function hs<T>(path: string, init: RequestInit = {}): Promise<T> {
    assertReadOnly(init.method || "GET", path);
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
    return (await res.json()) as T;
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
        const o = await hs<Obj>(`/crm/v3/objects/companies/${encodeURIComponent(id)}?properties=${COMPANY_PROPS.join(",")}`);
        return toCompany(o);
      } catch (e) {
        if (e instanceof HubSpotError && e.status === 404) return null;
        throw e;
      }
    },

    async companyContacts(id) {
      const assoc = await hs<{ results: { toObjectId: number | string }[] }>(
        `/crm/v4/objects/companies/${encodeURIComponent(id)}/associations/contacts?limit=20`,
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

    // API historique de HubSpot (contacts v1) : retrouve un contact à partir du cookie hubspotutk.
    async contactByUtk(utk) {
      try {
        const r = await hs<{ vid?: number; "canonical-vid"?: number; "is-contact"?: boolean; properties?: Record<string, { value?: string }> }>(
          `/contacts/v1/contact/utk/${encodeURIComponent(utk)}/profile?property=firstname&property=lastname&property=email&property=jobtitle&property=phone`,
        );
        // HubSpot renvoie aussi un profil pour les visiteurs anonymes : seuls les vrais contacts comptent.
        if (!r.vid || r["is-contact"] !== true) return null;
        const p = r.properties || {};
        if (!p.email?.value && !p.firstname?.value && !p.lastname?.value) return null;
        const id = String(r["canonical-vid"] ?? r.vid);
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

    async contactByEmail(email) {
      const res = await hs<{ results: Obj[] }>(`/crm/v3/objects/contacts/search`, {
        method: "POST",
        body: JSON.stringify({
          filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: email }] }],
          properties: ["firstname", "lastname", "email", "jobtitle", "phone", "mobilephone"], limit: 1,
        }),
      });
      const o = res.results[0];
      if (!o) return null;
      const contact: HsContact = {
        id: o.id,
        name: [o.properties.firstname, o.properties.lastname].filter(Boolean).join(" ") || o.properties.email || email,
        email: o.properties.email || email,
        jobtitle: o.properties.jobtitle || null,
        phone: o.properties.phone || o.properties.mobilephone || null,
        url: contactUrl(o.id),
      };
      let company: HsCompany | null = null;
      try {
        const assoc = await hs<{ results: { toObjectId: number | string }[] }>(
          `/crm/v4/objects/contacts/${encodeURIComponent(o.id)}/associations/companies?limit=1`,
        );
        if (assoc.results[0]) company = await this.getCompany(String(assoc.results[0].toObjectId));
      } catch { /* sans entreprise */ }
      return { contact, company };
    },

    async emailOfContact(id) {
      if (!/^\d{1,20}$/.test(id)) return null;
      try {
        const o = await hs<Obj>(`/crm/v3/objects/contacts/${id}?properties=email`);
        return o.properties.email || null;
      } catch {
        return null;
      }
    },

    async companyByUtk(utk) {
      const contact = await this.contactByUtk(utk);
      if (!contact) return null;
      try {
        const assoc = await hs<{ results: { toObjectId: number | string }[] }>(
          `/crm/v4/objects/contacts/${encodeURIComponent(contact.id)}/associations/companies?limit=1`,
        );
        const first = assoc.results[0];
        return first ? await this.getCompany(String(first.toObjectId)) : null;
      } catch {
        return null;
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
    async companyContacts(id) {
      return contacts.get(id) ?? [];
    },
    async contactByUtk(utk) {
      return utk === "demo-utk-claire" ? contacts.get("9001")![0] : null;
    },
    async companyByUtk(utk) {
      return utk === "demo-utk-claire" ? companies.get("9001")! : null;
    },
    async emailOfContact(id) {
      for (const list of contacts.values()) { const c = list.find((x) => x.id === id); if (c) return c.email; }
      return null;
    },
    async contactByEmail(email) {
      for (const [id, list] of contacts) {
        const contact = list.find((c) => c.email?.toLowerCase() === email.toLowerCase());
        if (contact) return { contact, company: companies.get(id) ?? null };
      }
      return null;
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
