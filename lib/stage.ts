import type { Stage, Status, VisitRaw } from "./types";

/**
 * Classement automatique d'un visiteur dans une colonne du tableau, avec les raisons en clair.
 * Réglable sans toucher au code :
 *  - COLD_CAMPAIGNS : campagnes de notoriété (morceaux de nom, séparés par des virgules)
 *  - HOT_PAGES : pages qui montrent une intention forte (contact, devis…)
 */
const list = (v: string | undefined, def: string) =>
  (v || def).split(",").map((s) => s.trim()).filter(Boolean);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const coldCampaignRe = () => new RegExp(list(process.env.COLD_CAMPAIGNS, "notori,ugc").map(esc).join("|"), "i");
const hotPageRe = () => new RegExp(list(process.env.HOT_PAGES, "contact,devis,tarif,rendez-vous,prendre-rdv").map(esc).join("|"), "i");

const SPACE = /^\/bureaux-flexibles\/([^/?#]+)/;
const ZONE = /^\/zone\/([^/?#]+)/;

/** « location-bureaux-paris-2-sentier-montorgueil » → « Paris 2 Sentier Montorgueil » */
function pretty(slug: string): string {
  const s = decodeURIComponent(slug)
    .replace(/^(location-(de-)?bureaux?-|espace-de-bureau-|bureaux?-)/, "")
    .replace(/-?(location-(de-)?bureaux?(-operes)?(-flexibles)?|bureaux-flex-office|flex-office)-?/g, " ")
    .replace(/-/g, " ").replace(/\s+/g, " ").trim();
  return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase()).replace(/\b(I{1,3}|Iv|Vi{0,3})\b/gi, (r) => r.toUpperCase()).slice(0, 40) || slug;
}

/** Nos propres visites (équipe, clients dans nos espaces) : rangées dans « Archivés ». */
const ownCompanyRe = () => new RegExp(list(process.env.OWN_COMPANY, "snapdesk,snap desk").map(esc).join("|"), "i");

export interface StageInput {
  companyName: string;
  visits: VisitRaw[]; // pages vues du visiteur, dans l'ordre
  sessions: number;
  isIsp: boolean;
  known: boolean; // entreprise ou personne déjà connue (HubSpot ou contact du Radar)
  status: Status;
  device: string | null;
  manual: Stage | null;
}

export function classify(i: StageInput): { stage: Stage; spaces: string[]; signals: string[]; coldCampaign: boolean } {
  const cold = coldCampaignRe();
  const hot = hotPageRe();
  const spaces = [...new Set(i.visits.map((p) => p.path.match(SPACE)?.[1]).filter((x): x is string => !!x).map(pretty))];
  const zones = [...new Set(i.visits.map((p) => p.path.match(ZONE)?.[1]).filter((x): x is string => !!x).map((z) => pretty(z.replace(/^paris-/, ""))))];
  const hotPages = i.visits.filter((p) => hot.test(p.path)).length;
  const campaigns = [...new Set(i.visits.map((p) => p.utmCampaign).filter((x): x is string => !!x))];
  const coldCampaign = campaigns.some((c) => cold.test(c));
  const days = new Set(i.visits.map((p) => p.ts.slice(0, 10))).size;

  const signals: string[] = [];
  if (i.status === "contacte" || i.status === "en_recherche") signals.push(i.status === "contacte" ? "Déjà contacté" : "En recherche de bureau");
  if (hotPages) signals.push("A vu la page contact / devis");
  if (spaces.length) signals.push(`Espace${spaces.length > 1 ? "s" : ""} vu${spaces.length > 1 ? "s" : ""} : ${spaces.slice(0, 3).join(", ")}${spaces.length > 3 ? "…" : ""}`);
  if (zones.length) signals.push(`Quartier${zones.length > 1 ? "s" : ""} : ${zones.slice(0, 3).join(", ")}`);
  if (i.visits.length >= 3) signals.push(`${i.visits.length} pages vues`);
  if (i.sessions > 1) signals.push(`Revenu ${i.sessions} fois${days > 1 ? ` sur ${days} jours` : ""}`);
  for (const c of campaigns.slice(0, 2)) signals.push(cold.test(c) ? `Venu par la vidéo (${c})` : `Pub : ${c}`);
  if (i.device === "mobile") signals.push("Sur téléphone");

  let stage: Stage;
  if (i.manual) stage = i.manual;
  else if (i.status === "pas_interesse" || (!i.isIsp && ownCompanyRe().test(i.companyName))) stage = "archive";
  else if (i.status === "contacte" || i.status === "en_recherche") stage = "contacte";
  else if (i.known) stage = "connu";
  else if (hotPages || (spaces.length && i.sessions >= 2) || i.sessions >= 3 || spaces.length >= 3) stage = "chaud";
  else if (spaces.length || zones.length || i.sessions >= 2 || i.visits.length >= 3) stage = "interesse";
  else if (coldCampaign) stage = "notoriete";
  else stage = "nouveau";

  return { stage, spaces, signals, coldCampaign };
}
