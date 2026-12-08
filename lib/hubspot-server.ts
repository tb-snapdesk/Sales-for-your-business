import { getStore } from "./db";
import { getHubSpot, HubSpotError } from "./hubspot";

/** Client HubSpot (lecture seule), ou null si HubSpot n'est pas configuré. */
export function hubspot() {
  return getHubSpot(getStore().mode === "demo");
}

export function hubspotErrorMessage(e: unknown): string {
  if (e instanceof HubSpotError) {
    if (e.status === 401) return "Jeton HubSpot invalide ou expiré (HUBSPOT_TOKEN).";
    if (e.status === 403) return `Droit de lecture manquant dans l'application privée HubSpot : ${e.message}`;
    if (e.status === 429) return "Trop de requêtes vers HubSpot, réessayez dans une minute.";
    return `HubSpot : ${e.message}`;
  }
  return e instanceof Error ? e.message : "Erreur inconnue";
}
