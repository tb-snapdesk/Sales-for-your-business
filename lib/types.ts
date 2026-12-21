export const STATUSES = [
  { id: "nouveau", label: "Nouveau" },
  { id: "a_contacter", label: "À contacter" },
  { id: "contacte", label: "Contacté" },
  { id: "en_recherche", label: "En recherche de bureau" },
  { id: "pas_interesse", label: "Pas intéressé" },
] as const;

export type Status = (typeof STATUSES)[number]["id"];

/** Résultat de l'identification d'une adresse IP. */
export interface IpIdentity {
  key: string; // identifiant stable de l'organisation (nom normalisé)
  name: string;
  domain: string | null;
  network: string | null; // nom du réseau (netname RDAP)
  country: string | null;
  isIsp: boolean; // FAI grand public, mobile, hébergeur, VPN : pas une entreprise identifiable
  source: string;
  category?: string; // nature du réseau d'après la base IP (fai, mobile, hebergeur, vpn, entreprise…)
}

/** Visite envoyée par le tag. */
export type Device = "mobile" | "tablette" | "ordinateur";

export interface Hit {
  url: string;
  path: string;
  title: string;
  referrer: string;
  visitorId: string | null; // seulement si consentement
  sessionId: string | null; // seulement si consentement
  hubspotutk: string | null; // seulement si consentement
  gaClientId: string | null; // identifiant Google Analytics (seulement si consentement)
  ip: string | null; // effacée au bout de 30 jours (IP_RETENTION_DAYS)
  device: Device | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  city: string | null;
  country: string | null;
  ts: Date;
}

export interface CompanyRow {
  id: string;
  name: string;
  domain: string | null;
  network: string | null;
  country: string | null;
  city: string | null;
  isIsp: boolean;
  status: Status;
  owner: string;
  notes: string;
  hubspotId: string | null;
  firstSeen: string;
  lastSeen: string;
  pageviews: number;
  sessions: number;
  keyPageviews: number;
  score: number;
  contacts: number; // nombre de contacts enregistrés dans le Radar
  nextFollowUp: string | null; // prochaine relance à faire (date), s'il y en a une
  // Enrichissement automatique (lecture HubSpot + annuaire public), stocké dans le Radar
  siren: string | null;
  headcount: string | null;
  hsOwner: string | null;
  hsLifecycle: string | null;
  dirigeant: string | null; // « Prénom NOM (qualité) » du premier dirigeant déclaré
  enrichedAt: string | null;
}

export interface Enrichment {
  hubspotId?: string | null;
  hsOwner?: string | null;
  hsLifecycle?: string | null;
  siren?: string | null;
  headcount?: string | null;
  dirigeant?: string | null;
}

export interface PageviewRow {
  id: string;
  url: string;
  path: string;
  title: string;
  referrer: string;
  visitorId: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  hubspotutk: string | null;
  ip?: string | null;
  device?: Device | null;
  gaClientId?: string | null;
  ts: string;
}

export interface CompanyPatch {
  status?: Status;
  owner?: string;
  notes?: string;
  hubspotId?: string | null;
  domain?: string | null;
  name?: string;
}

/* ------------------------------------------------------------------ */
/* Contacts et suivi des échanges : stockés uniquement dans le Radar   */
/* ------------------------------------------------------------------ */

export interface Contact {
  id: string;
  companyId: string;
  name: string;
  jobtitle: string;
  email: string;
  phone: string;
  linkedin: string;
  notes: string;
  hubspotId: string | null; // si le contact a été copié depuis HubSpot (lecture seule)
  createdAt: string;
}

export type ContactInput = Partial<Pick<Contact, "name" | "jobtitle" | "email" | "phone" | "linkedin" | "notes" | "hubspotId">>;

export const ACTIVITY_TYPES = [
  { id: "appel", label: "Appel" },
  { id: "email", label: "E-mail" },
  { id: "linkedin", label: "LinkedIn" },
  { id: "rdv", label: "Rendez-vous / visite" },
  { id: "note", label: "Note" },
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number]["id"];

/** Un échange passé, ou une relance à faire si dueAt est renseigné. */
export interface Activity {
  id: string;
  companyId: string;
  contactId: string | null;
  contactName: string | null;
  type: ActivityType;
  body: string;
  dueAt: string | null;
  done: boolean;
  author: string;
  createdAt: string;
}

export interface ActivityInput {
  type: ActivityType;
  body: string;
  contactId: string | null;
  dueAt: string | null;
  author: string;
}

/**
 * Colonnes du tableau (Kanban). Classement automatique, sauf si un commercial a déplacé la carte.
 * « notoriete » : venus d'une campagne de notoriété (vidéo UGC…) sans autre signe d'intérêt :
 * rangés à part, hors du tableau principal.
 */
export const STAGES = [
  // Colonne réservée : rien n'y arrive automatiquement (ni le classement, ni Claude). Seul un humain y glisse un prospect.
  { id: "ultra", label: "ULTRA", hint: "Prospects choisis à la main. Rien n'arrive ici automatiquement." },
  { id: "nouveau", label: "Nouveaux visiteurs", hint: "Une seule visite, pas encore de signe d'intérêt" },
  { id: "interesse", label: "Intéressés", hint: "A regardé un espace, ou revient sur le site" },
  { id: "chaud", label: "Chauds", hint: "Espaces vus et visites répétées, ou page contact / devis" },
  { id: "connu", label: "Contacts HubSpot", hint: "Personne ou entreprise déjà connue : on sait qui appeler" },
  { id: "contacte", label: "Déjà contactés", hint: "Pris en charge par un commercial" },
] as const;
export const HIDDEN_STAGES = [
  // Section réservée : seul le détenteur du code ULTRA (variable ULTRA_PASSWORD) peut y mettre ou en retirer une carte.
  { id: "ultra", label: "ULTRA" },
  { id: "notoriete", label: "Notoriété (vidéo UGC)" },
  { id: "archive", label: "Archivés" },
  { id: "supprime", label: "Corbeille" },
] as const;
export type Stage = (typeof STAGES)[number]["id"] | (typeof HIDDEN_STAGES)[number]["id"];
export const ALL_STAGE_IDS: readonly string[] = [...STAGES, ...HIDDEN_STAGES].map((s) => s.id);

/** Un visiteur (navigateur avec cookie, sinon adresse IP), connu ou anonyme. */
export interface VisitorRow {
  key: string;
  companyId: string;
  companyName: string;
  isIsp: boolean;
  people: { id: string; name: string; phone: string; email: string; jobtitle: string; notes?: string }[]; // contacts du Radar de l'entreprise
  ipHint: IpHint | null; // ce que le Radar a appris de cette adresse IP (clic e-mail, nommage manuel…)
  domain: string | null;
  status: Status;
  hubspotId: string | null;
  hsOwner: string | null;
  hsLifecycle: string | null;
  headcount: string | null;
  dirigeant: string | null;
  city: string | null;
  firstSeen: string;
  lastSeen: string;
  pageviews: number;
  sessions: number;
  keyPageviews: number;
  source: string | null; // campagne, source ou site d'où il vient
  lastPath: string;
  ip: string | null;
  device: Device | null;
  cookie: boolean;
  stage: Stage;
  stageManual: boolean; // déplacé à la main par un commercial
  spaces: string[]; // espaces Snapdesk consultés (fiches /bureaux-flexibles/…)
  signals: string[]; // pourquoi il est dans cette colonne, en clair
  coldCampaign: boolean; // arrivé par une campagne de notoriété
  foundBy: "radar" | "leadfeeder" | null; // qui a identifié ce visiteur en premier (null : anonyme)
  /** Visiteurs Leadfeeder : le Radar l'a-t-il aussi reconnu lui-même (sur une autre visite) ? */
  radarToo: boolean;
  /** Visiteurs Leadfeeder : comment le Radar voyait la visite avant (ex. « Opérateur (box, fibre) »), si connu. */
  radarSawAs: string | null;
  /** Est-on sûr que cette entreprise a visité le site ? (voir lib/proof.ts) */
  proof: "certain" | "probable" | "a_verifier" | null; // null : visiteur anonyme
  proofWhy: string;
}

/** Ligne brute utilisée pour construire la liste des visiteurs. */
export interface IpHint {
  person: string | null;
  source: string;
  manual: boolean;
}

export interface VisitRaw {
  companyId: string; visitorId: string | null; sessionId: string | null; ip: string | null; device?: Device | null;
  /** Qui a rattaché cette visite à une entreprise, et quand (null : visite d'avant le suivi). */
  foundBy?: "radar" | "leadfeeder" | null; foundAt?: string | null;
  /** Comment l'enregistrement a résolu l'IP (source) et le type de réseau vu. */
  resolvedBy?: string | null; netCategory?: string | null; netName?: string | null;
  path: string; url: string; referrer: string; utmSource: string | null; utmCampaign: string | null; ts: string;
}
