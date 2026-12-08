/**
 * Apollo.io, utilisé uniquement à la demande (bouton « Go » de la page /apollo) :
 * - recherche des décideurs d'une entreprise : gratuite (0 crédit) ;
 * - révélation de l'e-mail d'une personne choisie : consomme des crédits Apollo (≈ 1 par e-mail).
 * Les contacts trouvés sont enregistrés dans le Radar, jamais dans HubSpot.
 */

const BASE = "https://api.apollo.io/api/v1";

export class ApolloError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function apolloConfigured(): boolean {
  return !!process.env.APOLLO_API_KEY;
}

async function call<T>(path: string, params: [string, string][]): Promise<T> {
  const key = process.env.APOLLO_API_KEY;
  if (!key) throw new ApolloError(503, "Clé Apollo non configurée (APOLLO_API_KEY).");
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(`${BASE}${path}${qs ? `?${qs}` : ""}`, {
    method: "POST",
    headers: { "x-api-key": key, "content-type": "application/json", accept: "application/json", "cache-control": "no-cache" },
    body: "{}",
    signal: AbortSignal.timeout(15000),
  }).catch((e: Error) => {
    throw new ApolloError(502, `Apollo injoignable (${e.message}).`);
  });
  const text = await res.text();
  if (!res.ok) {
    const msg = res.status === 401 || res.status === 403
      ? "Apollo refuse la clé (vérifiez qu'elle est valide et que votre abonnement donne accès à l'API)."
      : res.status === 429 ? "Limite Apollo atteinte, réessayez plus tard." : `Apollo a répondu ${res.status}.`;
    throw new ApolloError(res.status, `${msg} ${text.slice(0, 200)}`);
  }
  return JSON.parse(text) as T;
}

export interface ApolloCandidate {
  id: string;
  name: string; // nom partiellement masqué tant que l'e-mail n'est pas révélé
  title: string | null;
  hasEmail: boolean;
  hasPhone: boolean;
}

/** Décideurs d'une entreprise (par domaine) pour ces intitulés de poste. Gratuit. */
export async function searchPeople(domain: string, titles: string[]): Promise<{ total: number; people: ApolloCandidate[] }> {
  const params: [string, string][] = [["q_organization_domains_list[]", domain.replace(/^www\./, "")], ["per_page", "15"], ["page", "1"]];
  for (const t of titles) params.push(["person_titles[]", t]);
  type P = { id: string; first_name?: string; last_name?: string; last_name_obfuscated?: string; name?: string; title?: string; has_email?: boolean; has_direct_phone?: boolean | string };
  const r = await call<{ people?: P[]; total_entries?: number; pagination?: { total_entries?: number } }>("/mixed_people/api_search", params);
  const people = (r.people ?? []).map((p) => ({
    id: p.id,
    name: p.name || [p.first_name, p.last_name || p.last_name_obfuscated].filter(Boolean).join(" ") || "(sans nom)",
    title: p.title ?? null,
    hasEmail: p.has_email !== false,
    hasPhone: p.has_direct_phone === true || p.has_direct_phone === "Yes",
  }));
  return { total: r.total_entries ?? r.pagination?.total_entries ?? people.length, people };
}

export interface ApolloPerson {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  emailStatus: string | null;
  linkedin: string | null;
  phone: string | null;
}

/** Révèle l'e-mail professionnel d'une personne. Consomme des crédits Apollo. */
export async function revealPerson(id: string): Promise<ApolloPerson | null> {
  type R = { person?: { id: string; name?: string; first_name?: string; last_name?: string; title?: string; email?: string; email_status?: string; linkedin_url?: string; phone_numbers?: { sanitized_number?: string; raw_number?: string }[] } };
  const r = await call<R>("/people/match", [["id", id], ["reveal_personal_emails", "false"]]);
  const p = r.person;
  if (!p) return null;
  return {
    id: p.id,
    name: p.name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "(sans nom)",
    title: p.title ?? null,
    email: p.email && !/email_not_unlocked/i.test(p.email) ? p.email : null,
    emailStatus: p.email_status ?? null,
    linkedin: p.linkedin_url ?? null,
    phone: p.phone_numbers?.[0]?.sanitized_number || p.phone_numbers?.[0]?.raw_number || null,
  };
}

export const DEFAULT_TITLES = [
  "CEO", "Directeur général", "Gérant", "Fondateur", "Président",
  "Office manager", "Directeur administratif et financier", "DAF", "Responsable des services généraux", "DRH",
];
