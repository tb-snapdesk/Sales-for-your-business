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
}

/** Visite envoyée par le tag. */
export interface Hit {
  url: string;
  path: string;
  title: string;
  referrer: string;
  visitorId: string | null; // seulement si consentement
  sessionId: string | null; // seulement si consentement
  hubspotutk: string | null; // seulement si consentement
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
