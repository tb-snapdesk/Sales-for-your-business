/**
 * Niveau de preuve d'une identification : est-on sûr que cette entreprise a bien visité le site ?
 *  - certain    : le visiteur s'est déclaré (formulaire, cookie HubSpot, clic dans un e-mail, IP nommée à la main)
 *                 ou l'adresse IP est enregistrée au registre au nom de l'entreprise ;
 *  - probable   : une seule source devine l'entreprise d'après l'IP (Leadfeeder seul, par exemple) ;
 *  - a_verifier : les sources se contredisent (e-mail déclaré d'une autre société que celle donnée par l'IP).
 * La recherche de personnes dans Apollo n'est ouverte que pour « certain ».
 * Fichier sans dépendance serveur : utilisé aussi par l'interface.
 */

export type Proof = "certain" | "probable" | "a_verifier";
export const PROOF_LABEL: Record<Proof, string> = { certain: "Confirmée", probable: "Probable", a_verifier: "À vérifier" };

const WEBMAIL =
  /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|orange|wanadoo|free|sfr|neuf|laposte|bbox|numericable|club-internet)\./i;

const bare = (d: string | null | undefined) => (d || "").replace(/^www\./, "").trim().toLowerCase();
const letters = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
const subsequence = (needle: string, hay: string) => {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i++;
  return i === needle.length;
};

/** Domaine professionnel d'un e-mail (null pour Gmail, Orange… ou une adresse invalide). */
export function proDomain(email: string | null | undefined): string | null {
  const d = bare((email || "").split("@")[1]);
  return d && d.includes(".") && !WEBMAIL.test(d) ? d : null;
}

/** Ce domaine d'e-mail appartient-il à cette entreprise (même site, ou nom qui correspond) ? */
export function sameOrg(name: string, domain: string | null | undefined, mailDomain: string): boolean {
  const d = bare(domain);
  const m = bare(mailDomain);
  if (!m) return false;
  if (d && (m === d || m.endsWith(`.${d}`) || d.endsWith(`.${m}`))) return true;
  const root = letters(m.split(".").slice(0, -1).join(""));
  const n = letters(name);
  if (root.length < 4 || !n) return false;
  if (d && letters(d.split(".")[0]) === root) return true;
  if (n === root) return true;
  // « fondation-droitcontinental.org » ↔ « Fondation pour le droit continental »
  return root.length >= 6 && root.length * 2 >= n.length && subsequence(root, n);
}

/** Contact dont l'e-mail a été donné par le visiteur lui-même (formulaire, cookie HubSpot, clic e-mail). */
export const DECLARED_NOTE = /cookie HubSpot|identifié par Leadfeeder|e-mail déclaré|Mailjet|lien d'un e-mail/i;
/** Contact copié automatiquement depuis la fiche HubSpot de l'entreprise. */
export const AUTO_HS_NOTE = /^Contact HubSpot de l'entreprise, copié/;

type Co = { name: string; domain: string | null };
type Person = { email: string; notes?: string };

/** Faux seulement pour un contact copié de HubSpot dont l'e-mail n'est pas au domaine de l'entreprise. */
export function coherentContact(c: Person, company: Co, extraDomain?: string | null): boolean {
  if (!AUTO_HS_NOTE.test(c.notes ?? "")) return true;
  const d = proDomain(c.email);
  if (!d) return false;
  return sameOrg(company.name, company.domain, d) || (!!extraDomain && sameOrg(company.name, extraDomain, d));
}

export interface ProofInput {
  companyId: string;
  company: Co;
  contacts: Person[];
  visits: { ip: string | null; foundBy?: string | null; resolvedBy?: string | null; netCategory?: string | null; netName?: string | null; device?: string | null }[];
  ipSource: (ip: string) => { source: string; manual: boolean } | null;
}

/**
 * Adresse qui ne peut pas désigner une entreprise précise, d'après le registre et la base IP
 * (mobile, VPN, serveur, passerelle de sécurité, Wi-Fi partagé, adresse qui change). Renvoie la raison, sinon null.
 */
export function sharedNetwork(category: string | null | undefined, netName: string | null | undefined, device?: string | null): string | null {
  const n = netName ?? "";
  if (category === "vpn") return "un VPN";
  if (/zscaler|netskope/i.test(n)) return "une passerelle de sécurité partagée par de nombreuses entreprises";
  if (category === "hebergeur") return "un serveur ou une passerelle cloud, pas la connexion d'un bureau";
  if (/wifirst|hotspot|guest/i.test(n)) return "un Wi-Fi partagé (résidence, hôtel, espace commun)";
  if (/starlink|spacex/i.test(n)) return "une connexion satellite grand public";
  if (!/ftt|dsl|fibre/i.test(n) && (category === "mobile" || /\bmobile\b|gprs|umts|\blte\b|\bcgn|lyca|lebara/i.test(n))) {
    return "un réseau mobile, partagé entre de très nombreux abonnés";
  }
  if (/\bdyn\b|dynamic/i.test(n)) return "une box dont l'adresse change régulièrement";
  // Téléphone ou tablette hors réseau d'entreprise : connexion personnelle (4G, Wi-Fi du domicile), pas celle d'un bureau.
  if ((device === "mobile" || device === "tablette") && category !== "entreprise" && category !== "education" && category !== "public") {
    return "un téléphone ou une tablette sur une connexion grand public";
  }
  return null;
}

export function proofOf(i: ProofInput): { proof: Proof; why: string } {
  if (/^(contact|personne)-/.test(i.companyId)) return { proof: "certain", why: "Personne reconnue (elle s'est identifiée elle-même)." };
  const declared = i.contacts.filter((c) => DECLARED_NOTE.test(c.notes ?? "") && proDomain(c.email));
  const ok = declared.find((c) => sameOrg(i.company.name, i.company.domain, proDomain(c.email)!));
  if (ok) return { proof: "certain", why: `Un visiteur a donné son e-mail professionnel (${ok.email}).` };
  if (declared.length) {
    return { proof: "a_verifier", why: `Un visiteur a donné un e-mail @${proDomain(declared[0].email)}, qui ne correspond pas à cette entreprise.` };
  }
  if (i.visits.some((v) => /formulaire|lien d'un e-mail/i.test(v.resolvedBy ?? ""))) {
    return { proof: "certain", why: "Le visiteur s'est identifié lui-même (formulaire du site ou lien d'un de vos e-mails)." };
  }
  if (i.visits.some((v) => v.resolvedBy === "hubspot")) {
    return { proof: "certain", why: "Visiteur reconnu par son cookie HubSpot : il a déjà rempli un formulaire ou cliqué dans un e-mail." };
  }
  const hints = i.visits.map((v) => (v.ip ? i.ipSource(v.ip) : null)).filter((h): h is { source: string; manual: boolean } => !!h);
  if (hints.some((h) => h.manual)) return { proof: "certain", why: "Adresse IP nommée à la main par l'équipe." };
  if (hints.some((h) => /cookie HubSpot|Mailjet|formulaire|lien d'un e-mail/i.test(h.source))) {
    return { proof: "certain", why: "Adresse IP apprise quand une personne de l'entreprise s'est identifiée (formulaire ou e-mail)." };
  }
  if (i.visits.some((v) => /registre|DNS inverse/i.test(v.resolvedBy ?? "") || (v.resolvedBy === "rdap" && v.foundBy === "radar"))) {
    return { proof: "certain", why: "Adresse IP enregistrée au registre internet au nom de cette entreprise." };
  }
  // Leadfeeder et Snitcher devinent l'entreprise d'après l'adresse IP : « probable » au mieux, même s'ils sont d'accord.
  const byTool = (v: ProofInput["visits"][number]) => v.foundBy === "leadfeeder" || v.foundBy === "snitcher";
  if (i.visits.some((v) => byTool(v) || /leadfeeder|snitcher/i.test(v.resolvedBy ?? "")) || hints.some((h) => /leadfeeder|snitcher/i.test(h.source))) {
    const tools = i.visits.filter(byTool);
    const who = [...new Set(tools.map((v) => (v.foundBy === "snitcher" ? "Snitcher" : "Leadfeeder")))];
    const label = who.length > 1 ? "Leadfeeder et Snitcher" : `${who[0] ?? "Leadfeeder"} seul`;
    const doubts = tools.map((v) => sharedNetwork(v.netCategory, v.netName, v.device));
    if (tools.length && doubts.every(Boolean)) {
      return { proof: "a_verifier", why: `Nommée par ${label}, mais l'adresse IP est ${doubts[0]} : elle ne peut pas désigner une entreprise précise.` };
    }
    return { proof: "probable", why: `Nommée par ${label}, d'après l'adresse IP : aucune preuve directe. Plusieurs sociétés peuvent partager cette adresse.` };
  }
  return { proof: "probable", why: "Identifiée d'après l'adresse IP, avant le suivi des preuves." };
}
