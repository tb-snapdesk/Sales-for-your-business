import type { NextRequest } from "next/server";
import { getStore } from "./db";
import { getHubSpot, HubSpotError, radarPropsFor } from "./hubspot";
import type { CompanyRow } from "./types";

export function appUrl(req: NextRequest): string {
  return process.env.APP_URL || req.nextUrl.origin;
}

export function hubspot() {
  return getHubSpot(getStore().mode === "demo");
}

export function hubspotErrorMessage(e: unknown): string {
  if (e instanceof HubSpotError) {
    if (e.status === 401) return "Jeton HubSpot invalide ou expiré (HUBSPOT_TOKEN).";
    if (e.status === 403) return `Droit manquant dans l'application privée HubSpot : ${e.message}`;
    if (e.status === 429) return "Trop de requêtes vers HubSpot, réessayez dans une minute.";
    return `HubSpot : ${e.message}`;
  }
  return e instanceof Error ? e.message : "Erreur inconnue";
}

/** Envoie score, statut, visites… d'une entreprise liée vers ses champs "Radar" dans HubSpot. */
export async function pushRadar(c: CompanyRow, req: NextRequest) {
  const hs = hubspot();
  if (!hs || !c.hubspotId) return;
  await hs.updateRadar([{ id: c.hubspotId, props: radarPropsFor(c, appUrl(req)) }]);
}
