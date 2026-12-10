/**
 * Données publiques des entreprises françaises : API « Recherche d'entreprises » de l'État
 * (recherche-entreprises.api.gouv.fr). Gratuite, sans clé, ~7 requêtes/seconde.
 * Donne SIREN, activité, effectif, adresse du siège et dirigeants déclarés.
 */

export interface Dirigeant {
  name: string;
  role: string | null;
  company: boolean; // personne morale (holding…) plutôt qu'une personne
}

export interface EntreprisePublique {
  siren: string;
  name: string;
  activityCode: string | null;
  headcount: string | null;
  category: string | null; // PME, ETI, GE
  active: boolean;
  created: string | null;
  address: string | null;
  city: string | null;
  establishments: number | null;
  dirigeants: Dirigeant[];
  url: string;
}

const TRANCHES: Record<string, string> = {
  "00": "0 salarié", "01": "1 à 2 salariés", "02": "3 à 5 salariés", "03": "6 à 9 salariés",
  "11": "10 à 19 salariés", "12": "20 à 49 salariés", "21": "50 à 99 salariés", "22": "100 à 199 salariés",
  "31": "200 à 249 salariés", "32": "250 à 499 salariés", "41": "500 à 999 salariés", "42": "1 000 à 1 999 salariés",
  "51": "2 000 à 4 999 salariés", "52": "5 000 à 9 999 salariés", "53": "10 000 salariés et plus",
};

const cap = (s: string) => s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());

/** Nom à chercher : sans forme juridique ni « (opérateur) », ou dérivé du domaine. */
export function searchTerm(name: string, domain: string | null): string {
  const cleaned = name
    .replace(/\(.*?\)/g, " ")
    .replace(/\b(sas|sasu|sa|sarl|eurl|sci|scop|inc|ltd|llc|gmbh|bv|nv|srl|spa)\b\.?/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned && !/^[a-z0-9-]+\.[a-z.]+$/i.test(cleaned)) return cleaned;
  return (domain || cleaned).replace(/^www\./, "").split(".")[0].replace(/-/g, " ");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toEntreprise(r: any): EntreprisePublique {
  const siege = r.siege ?? {};
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dirigeants: Dirigeant[] = (Array.isArray(r.dirigeants) ? r.dirigeants : []).slice(0, 12).map((d: any) => {
    const isCompany = d.type_dirigeant === "personne morale" || (!d.nom && !!d.denomination);
    const person = [d.prenoms ? cap(String(d.prenoms).split(" ")[0]) : "", d.nom ? String(d.nom).toUpperCase() : ""].filter(Boolean).join(" ");
    return { name: isCompany ? String(d.denomination || d.siren || "Société") : person || "(inconnu)", role: d.qualite ?? null, company: isCompany };
  });
  return {
    siren: String(r.siren ?? ""),
    name: String(r.nom_complet || r.nom_raison_sociale || r.siren || "(sans nom)"),
    activityCode: r.activite_principale ?? siege.activite_principale ?? null,
    headcount: r.tranche_effectif_salarie ? TRANCHES[r.tranche_effectif_salarie] ?? null : null,
    category: r.categorie_entreprise ?? null,
    active: r.etat_administratif ? r.etat_administratif === "A" : true,
    created: r.date_creation ?? null,
    address: siege.adresse ?? null,
    city: siege.libelle_commune ?? null,
    establishments: typeof r.nombre_etablissements_ouverts === "number" ? r.nombre_etablissements_ouverts : null,
    dirigeants: dirigeants.sort((a, b) => Number(a.company) - Number(b.company)),
    url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${r.siren}`,
  };
}

export async function searchEntreprises(q: string): Promise<EntreprisePublique[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const url = /^\d{9}$/.test(term.replace(/\s/g, ""))
    ? `https://recherche-entreprises.api.gouv.fr/search?q=${term.replace(/\s/g, "")}&per_page=1`
    : `https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(term)}&per_page=10&etat_administratif=A`;
  const res = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "RadarProspects/1.0" },
    signal: AbortSignal.timeout(8000),
    next: { revalidate: 86400 },
  });
  if (!res.ok) throw new Error(`Annuaire des entreprises indisponible (${res.status})`);
  const data = (await res.json()) as { results?: unknown[] };
  return (data.results ?? []).map(toEntreprise);
}

const plain = (s: string) => searchTerm(s, null).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\b(groupe|group|france|holding)\b/g, " ").replace(/[^a-z0-9]/g, "");

/**
 * La société de l'annuaire qui est sûrement la bonne : même nom exact, et une seule société active
 * porte ce nom. En cas d'homonymes (ou de nom approchant), on ne renvoie rien plutôt qu'un dirigeant faux.
 */
export function verifiedEntreprise(results: EntreprisePublique[], name: string): EntreprisePublique | null {
  const n = plain(name);
  if (n.length < 3) return null;
  const exact = results.filter((r) => plain(r.name) === n);
  return exact.length === 1 ? exact[0] : null;
}
