import dns from "node:dns/promises";
import type { IpIdentity } from "./types";
import { CATEGORY_LABEL, DEAD_END, networkOf, rdapCacheGet, rdapCachePut, type NetworkInfo } from "./ipbase";

/**
 * Identification "IP -> organisation" à partir des registres publics (RDAP / WHOIS).
 *
 * Gratuit et sans clé : on interroge le RIPE, qui redirige vers le bon registre
 * (ARIN, APNIC…) pour les adresses hors d'Europe. Ça fonctionne quand l'entreprise possède sa
 * propre plage d'IP (grands comptes, ETI, administrations, écoles…). Pour une
 * PME qui passe par une box Orange/SFR/Free, le registre ne renvoie que le FAI :
 * on la marque alors isIsp = true et elle n'apparaît pas comme prospect.
 *
 * Pour aller plus loin (étape 3), on pourra brancher un fournisseur payant
 * spécialisé (IPinfo, Snitcher, Clearbit Reveal/Breeze Intelligence…) derrière
 * la même fonction.
 */

const ISP_PATTERNS = [
  // FAI et opérateurs mobiles français
  /orange/i, /france ?telecom/i, /wanadoo/i, /\bsfr\b/i, /numericable/i, /\bfree\b/i,
  /proxad/i, /iliad/i, /bouygues/i, /\bbytel\b/i, /\bred by sfr/i, /sosh/i, /completel/i,
  /nordnet/i, /coriolis/i, /lebara/i, /\bnrj ?mobile/i,
  // FAI européens courants
  /deutsche telekom/i, /vodafone/i, /telefonica/i, /proximus/i, /swisscom/i, /\bkpn\b/i,
  /\bbt\b/i, /virgin media/i, /\bsky\b/i, /comcast/i, /verizon/i, /at&t/i, /t-mobile/i,
  /liberty global/i, /telenet/i, /voo\b/i,
  // Hébergeurs, clouds, CDN, VPN, relais
  /amazon/i, /\baws\b/i, /google/i, /microsoft/i, /azure/i, /\bovh/i, /scaleway/i,
  /online s\.?a\.?s/i, /hetzner/i, /digitalocean/i, /linode/i, /akamai/i, /cloudflare/i,
  /fastly/i, /apple/i, /icloud/i, /zscaler/i, /m247/i, /datacamp/i, /leaseweb/i,
  /choopa/i, /vultr/i, /oracle/i, /ionos/i, /1&1/i, /contabo/i, /nordvpn/i, /proton/i,
  /private relay/i, /packethub/i, /\bvpn\b/i, /mullvad/i, /surfshark/i, /expressvpn/i, /webaxys/i, /ikoula/i, /o2switch/i, /gandi/i, /infomaniak/i, /hostinger/i,
  /lyca/i, /wifirst/i, /starlink/i, /spacex/i, /anexia/i, /cogent/i, /alphalink/i, /abovenet/i, /vialis/i,
  /convergence/i, /hubone/i, /nerim/i, /keyyo/i, /renater/i, /ziggo/i, /\bupc\b/i, /\bgtt\b/i,
  /free ?pro/i, /zayo/i, /eurofiber/i, /hurricane electric/i, /oxylabs/i, /cato ?networks/i, /naitways/i, /openip/i,
];

// Mots génériques : cherchés seulement dans le nom de l'organisation et du réseau, pas dans les
// remarques libres du registre (« Worldline France hosting » est une vraie entreprise).
const GENERIC_PATTERNS = [
  /hosting/i, /datacenter/i, /data center/i, /colocation/i,
  /broadband/i, /telecom/i, /mobile/i, /m[oó]vil/i, /cable/i, /residential/i, /\bdsl\b/i, /\badsl\b/i,
  // FAI étrangers (Brésil, Espagne, Italie…) : « Servicos de Internet », « Provedor », « Telecomunicações »
  /servi[cç]os? de internet/i, /provedor/i, /telecomunica/i, /internet service provider/i, /\bisp\b/i,
  // Identifiants techniques du registre sans nom d'entreprise (« AS3257-IPAM-MNT »)
  /\bipam\b/i, /^as\d+\b/i, /^inconnu\b/i,
];

/**
 * Nom qui désigne un opérateur ou un code technique du registre, pas une entreprise visiteuse :
 * identifiant de gestionnaire (« NAITWAYS-MNT », « lir-us-wookra-1-MNT », « TELUS-FIBRE-CBRVBC01 »)
 * ou opérateur étranger (« Paul Bunyan Communications », « Natural Wireless »).
 */
const HANDLE = /(^|[-_])(mnt|maint)([-_]|$)|^lir-|^[a-z]{2}-[a-z0-9]+(-\d+)?$|^[A-Z0-9]+([-_][A-Z0-9]+)+$/;
const TELECOM_WORDS = /communications?\b|wireless|telephone|t[eé]l[eé]phon|cellular|\bfib(re|er)\b|\binternet\b|\bnetworks?\b|gsm/i;
// Dans le nom de la plage : seulement les mots qui désignent sans ambiguïté un pool d'abonnés (« LOREAL-NET-1 » reste une entreprise).
const POOL_WORDS = /dynamic|[-_ ]pool\b|dhcp|reassign|cellular|customers/i;
export function operatorLike(orgName?: string | null, network?: string | null): boolean {
  const n = (orgName ?? "").trim();
  return HANDLE.test(n) || TELECOM_WORDS.test(n) || POOL_WORDS.test(network ?? "");
}

export function looksLikeIsp(orgName?: string | null, network?: string | null, remarks?: string | null): boolean {
  const names = [orgName, network].filter(Boolean).join(" ");
  if (!names) return true;
  const all = `${names} ${remarks ?? ""}`;
  return ISP_PATTERNS.some((re) => re.test(all)) || GENERIC_PATTERNS.some((re) => re.test(names));
}

export function isPrivateIp(ip: string): boolean {
  return (
    /^(10\.|127\.|192\.168\.|169\.254\.|0\.)/.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip === "::1" ||
    /^f[cd]/i.test(ip) ||
    /^fe80/i.test(ip)
  );
}

export function normalizeKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\b(sas|sasu|sa|sarl|eurl|gmbh|ltd|limited|inc|llc|bv|nv|srl|spa)\b/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "inconnu";
}

// Domaines de contact des opérateurs : nom lisible à la place des codes du registre (FT-BRX, PROXAD-MNT…).
const ISP_DOMAINS: [RegExp, string][] = [
  [/(^|\.)(orange|francetelecom|orange-business)\.(com|fr|net)$/, "Orange"],
  [/(^|\.)(proxad\.net|free\.fr|freemobile\.fr|iliad\.fr)$/, "Free"],
  [/(^|\.)(sfr\.(fr|com|net)|gaoland\.net|numericable\.fr|ldcom\.fr|altice\.fr)$/, "SFR"],
  [/(^|\.)(bouyguestelecom\.fr|bytel\.fr|bouygtel\.fr)$/, "Bouygues Telecom"],
  [/(^|\.)unyc\.(io|fr|com)$/, "Unyc"],
  [/(^|\.)ipefix\.(net|fr|com)$/, "Ipefix"],
  [/(^|\.)lebara\.(com|fr|net)$/, "Lebara"],
  [/(^|\.)(completel\.fr|colt\.net)$/, "Colt / Completel"],
];

const GENERIC_MAIL_DOMAINS = /(ripe\.net|arin\.net|apnic\.net|lacnic\.net|afrinic\.net|gmail\.com|hotmail|outlook|yahoo|orange\.fr|wanadoo|sfr\.fr|free\.fr)$/i;

type Vcard = [string, unknown, string, unknown][];
interface RdapEntity {
  roles?: string[];
  vcardArray?: [string, Vcard];
  entities?: RdapEntity[];
}
interface RdapResponse {
  name?: string;
  startAddress?: string;
  endAddress?: string;
  ipVersion?: string;
  country?: string;
  remarks?: { description?: string[] }[];
  entities?: RdapEntity[];
}

function vcardValue(e: RdapEntity, field: string): string | null {
  const card = e.vcardArray?.[1];
  const item = card?.find((x) => x[0] === field);
  return item ? String(item[3]) : null;
}

function flatten(entities: RdapEntity[] = []): RdapEntity[] {
  return entities.flatMap((e) => [e, ...flatten(e.entities)]);
}

// Petit cache en mémoire (une instance serverless garde ses variables quelques minutes).
const cache = new Map<string, { at: number; value: IpIdentity | null }>();
const CACHE_MS = 6 * 60 * 60 * 1000;

export async function identifyIp(ip: string): Promise<IpIdentity | null> {
  if (!ip || isPrivateIp(ip)) return null;
  const hit = cache.get(ip);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  let value: IpIdentity | null = null;
  try {
    // Couche 0 : base IP (réseau mobile, serveur, VPN → inutile de chercher une entreprise).
    const net = await networkOf(ip).catch((e) => {
      console.error("[radar] base IP", (e as Error).message);
      return null;
    });
    if (net && DEAD_END.includes(net.category)) {
      value = deadEnd(net);
      cache.set(ip, { at: Date.now(), value });
      return value;
    }
    // Couche 3 : registre (RDAP), avec un cache permanent par plage.
    value = await rdapCacheGet(ip).catch(() => null);
    const res = value ? null : await rdapFetch(ip);
    if (res) {
      const data = (await res.json()) as RdapResponse;
      const all = flatten(data.entities);
      const registrant =
        all.find((e) => e.roles?.includes("registrant") && vcardValue(e, "kind") === "org") ??
        all.find((e) => e.roles?.includes("registrant")) ??
        all.find((e) => vcardValue(e, "kind") === "org");
      let orgName = (registrant && vcardValue(registrant, "fn")) || data.name || "Inconnu";
      const remarks = (data.remarks ?? []).flatMap((r) => r.description ?? []).join(" ");

      const emails = all
        .map((e) => vcardValue(e, "email"))
        .filter((m): m is string => !!m && m.includes("@"))
        .map((m) => m.split("@")[1].toLowerCase())
        .filter((d) => !GENERIC_MAIL_DOMAINS.test(d));

      const allDomains = all
        .map((e) => vcardValue(e, "email"))
        .filter((m): m is string => !!m && m.includes("@"))
        .map((m) => m.split("@")[1].toLowerCase());
      const ispDomain = allDomains.find((d) => ISP_DOMAINS.some(([re]) => re.test(d)));
      const ispName = ispDomain ? ISP_DOMAINS.find(([re]) => re.test(ispDomain))![1] : null;
      // Code du registre (« ORG-WS55-RIPE ») à la place d'un nom : on prend le domaine de contact.
      if (/^ORG-[A-Z0-9]+-RIPE$/i.test(orgName) && emails[0]) {
        orgName = emails[0].split(".")[0].replace(/[-_]+/g, " ").replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());
      }
      const shownName = ispName ? `${ispName} (opérateur)` : orgName;
      value = {
        key: normalizeKey(shownName),
        name: shownName,
        domain: emails[0] ?? null,
        network: data.name ?? null,
        country: data.country ?? null,
        isIsp: !!ispName || looksLikeIsp(orgName, data.name, remarks),
        source: "rdap",
      };
      // Plage déclarée au registre au nom du client de l'opérateur (ligne pro avec IP fixe) :
      // le nom du réseau est celui de l'entreprise (ex. « FR-COMEARTH », 8 adresses chez Orange).
      const client = value.isIsp ? customerAssignment(data, remarks) : null;
      if (client) {
        const clientDomain = allDomains.find((d) => !GENERIC_MAIL_DOMAINS.test(d) && !ISP_DOMAINS.some(([re]) => re.test(d))) ?? null;
        value = { ...value, key: normalizeKey(client), name: client, domain: clientDomain, isIsp: false, source: "registre (client opérateur)" };
      } else if (/zscaler/i.test(`${orgName} ${data.name}`)) {
        // Passerelle de sécurité des grandes entreprises : on sait que c'est un grand compte, pas lequel.
        value = { ...value, key: "grand-compte-zscaler", name: "Grande entreprise (passerelle Zscaler)" };
      }
      if (data.startAddress && data.endAddress) await rdapCachePut(data.startAddress, data.endAddress, value).catch(() => {});
    }
    if (value && !value.isIsp && value.source === "rdap") {
      // Le registre donne un nom, mais c'est celui de l'opérateur du réseau (ou un code technique) : pas une entreprise visiteuse.
      const own = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      const asn = own(net?.asName ?? ""), org = own(value.name);
      const operatorBlock = !!net && ["fai", "hebergeur", "mobile"].includes(net.category) && asn.length > 3 && org.length > 3
        && (asn.includes(org.slice(0, 6)) || org.includes(asn.slice(0, 6)));
      if (operatorBlock || operatorLike(value.name, value.network)) value = { ...value, isIsp: true };
    }
    if (value) {
      if (net) value = { ...value, category: value.isIsp ? net.category : "entreprise" };
      // Couche 4 : le nom DNS de l'adresse IP (certaines entreprises le personnalisent).
      if (value.isIsp) {
        const fromDns = await reverseDnsCompany(ip);
        if (fromDns) value = { ...value, ...fromDns, category: "entreprise" };
      }
    } else if (net) {
      // Registre injoignable : on garde au moins ce que dit la base IP.
      value = { key: `as${net.asn}`, name: net.asName ?? `Réseau AS${net.asn}`, domain: null, network: null,
        country: net.country, isIsp: net.category !== "entreprise", source: "base IP", category: net.category };
    }
  } catch (e) {
    console.error("[radar] identification IP impossible", (e as Error).message);
    value = null;
  }
  // Un échec (registre injoignable) n'est gardé qu'une minute, pour réessayer à la page suivante.
  cache.set(ip, { at: value ? Date.now() : Date.now() - CACHE_MS + 60_000, value });
  return value;
}

/** IP qui ne mènera jamais à une entreprise : téléphone en 4G, serveur, VPN. */
function deadEnd(net: NetworkInfo): IpIdentity {
  const who = net.list && net.listSource ? net.listSource : net.asName ?? (net.asn ? `AS${net.asn}` : "Réseau");
  const label = net.list === "tor" ? "Tor" : CATEGORY_LABEL[net.category];
  return {
    key: `reseau-${net.category}-${net.asn ?? net.list ?? "x"}`,
    name: `${who} (${label})`,
    domain: null, network: null, country: net.country, isIsp: true,
    source: net.list ? `liste ${net.list} (${net.listSource})` : "base IP (type de réseau)",
    category: net.category,
  };
}

// Noms de réseau génériques des opérateurs (pools d'abonnés, infrastructure…).
const GENERIC_NETNAME =
  /adsl|dsl|ftth|fttx|fttb|ftto|pool|\bbas\b|-bas|broadband|cable|wireline|wireless|subscri|dynamic|static|customer|client|users?\b|user-|internet|mobile|ip2000|infra|nat\b|cgn|residential|reseau|network|backbone|pppoe|dhcp|ip-?pool|^fr-ipefix|^bouygtel|^sfr|^ncnum|^fr-ncnum|orange|wanadoo|numericable|proxad|free|bytel|unyc|lebara|completel|colt/i;

/** Nom d'entreprise si la plage est une petite attribution au nom d'un client de l'opérateur. */
function customerAssignment(data: RdapResponse, remarks: string): string | null {
  const net = data.name || "";
  if (!net || GENERIC_NETNAME.test(net) || GENERIC_NETNAME.test(remarks.slice(0, 80))) return null;
  if (ISP_PATTERNS.some((re) => re.test(net))) return null;
  // Petite plage seulement (IPv4 : 256 adresses au plus) : un grand bloc est un pool d'abonnés.
  const toNum = (a?: string) => (a && /^\d+\.\d+\.\d+\.\d+$/.test(a) ? a.split(".").reduce((n, x) => n * 256 + Number(x), 0) : null);
  const start = toNum(data.startAddress);
  const end = toNum(data.endAddress);
  if (start === null || end === null || end - start + 1 > 256) return null;
  const cleaned = net
    .replace(/^(net-)?(fr|eu|be|ch|lu|uk|gb|de)-/i, "")
    .replace(/-?(net|lan|wan|ip|ips|ipv4|fibre|fiber|sdsl|\d{6,8}|\d+)$/gi, "")
    .replace(/[-_]+/g, " ")
    .trim();
  if (cleaned.length < 3) return null;
  return cleaned.toLowerCase().replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());
}

// Domaines des noms DNS génériques (abonnés des opérateurs, hébergeurs, clouds).
const GENERIC_DNS = /(wanadoo|orange|francetelecom|proxad|free|sfr|numericable|bbox|bouyguestelecom|bytel|unyc|ipefix|completel|colt|lebara|amazonaws|googleusercontent|1e100|cloudfront|akamai|cloudflare|azure|microsoft|ovh|scaleway|online|hetzner|your-server|linode|digitalocean|vultr|zscaler|apple|icloud|static|dynamic|dsl|adsl|ftth|fibre|cable|pool|customer|client|dhcp|ppp|in-addr|ip6|arpa|rev|host|res|abo)\b/i;

/** Nom DNS de l'IP qui désigne un domaine d'entreprise (ex. mail.acme.fr → acme.fr). */
async function reverseDnsCompany(ip: string): Promise<Partial<IpIdentity> | null> {
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 1500)),
    ]);
    for (const host of names) {
      const labels = host.toLowerCase().replace(/\.$/, "").split(".");
      if (labels.length < 2) continue;
      const twoLevel = /^(co|com|org|gouv|asso|net)$/.test(labels[labels.length - 2]) && labels.length >= 3;
      const domain = labels.slice(twoLevel ? -3 : -2).join(".");
      const root = domain.split(".")[0];
      // Un nom générique ou rempli de chiffres (adresse IP recopiée) n'apprend rien.
      if (GENERIC_DNS.test(host) || /\d{1,3}[-.]\d{1,3}[-.]\d{1,3}/.test(host) || root.length < 3) continue;
      // Nom d'opérateur ou d'hébergeur (« freepro.com », « google.com ») ou domaine interne (« hyperv.local »).
      if (ISP_PATTERNS.some((re) => re.test(root)) || /\.(local|lan|internal|home|corp|localdomain)$/.test(domain)) continue;
      const name = root.replace(/[-_]+/g, " ").replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());
      return { key: normalizeKey(domain), name, domain, isIsp: false, source: "DNS inverse" };
    }
  } catch {
    /* pas de nom DNS */
  }
  return null;
}

/**
 * Interroge d'abord le RIPE (registre européen, la plupart des visiteurs français) : il renvoie
 * lui-même vers l'ARIN, l'APNIC… pour les autres adresses. rdap.org sert de secours ; il est derrière
 * Cloudflare et refuse souvent les requêtes venant de serveurs (403), d'où l'ordre.
 */
async function rdapFetch(ip: string): Promise<Response | null> {
  const id = encodeURIComponent(ip);
  for (const url of [`https://rdap.db.ripe.net/ip/${id}`, `https://rdap.org/ip/${id}`]) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/rdap+json", "user-agent": "RadarProspects/1.0 (rdap lookup)" },
        redirect: "follow",
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok && (res.headers.get("content-type") || "").includes("json")) return res;
      console.error("[radar] RDAP", url.split("/ip/")[0], res.status);
    } catch (e) {
      console.error("[radar] RDAP", url.split("/ip/")[0], (e as Error).message);
    }
  }
  return null;
}

const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|monitor|preview|facebookexternalhit|curl|wget|python|axios|node-fetch/i;
/** Type d'appareil d'après le navigateur. */
export function deviceOf(ua: string | null): "mobile" | "tablette" | "ordinateur" | null {
  if (!ua) return null;
  if (/ipad|tablet|kindle|silk|(android(?!.*mobile))/i.test(ua)) return "tablette";
  if (/mobi|iphone|ipod|android|windows phone|blackberry|opera mini/i.test(ua)) return "mobile";
  return "ordinateur";
}

export function isBot(userAgent: string | null): boolean {
  return !userAgent || BOT_UA.test(userAgent);
}
