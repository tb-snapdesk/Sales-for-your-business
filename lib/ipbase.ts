import { neon } from "@neondatabase/serverless";
import type { IpIdentity } from "./types";

/**
 * Base IP du Radar, construite à partir de sources publiques gratuites :
 *  - iptoasn.com (domaine public)      : chaque plage IP du monde → son réseau (ASN) et son propriétaire
 *  - PeeringDB                          : type de chaque réseau (opérateur, hébergeur, entreprise, école…)
 *  - AWS, Google Cloud, Cloudflare      : plages des serveurs (jamais un vrai visiteur)
 *  - Tor Project, X4BNet lists_vpn      : sorties Tor et fournisseurs de VPN
 * + un cache permanent des réponses du registre RIPE, par plage (et non par IP).
 *
 * Sert de « couche 0 » : on sait tout de suite si une IP est un téléphone, un serveur ou un VPN
 * (inutile de chercher plus loin), et chaque identification garde sa source.
 */

export type NetCategory = "fai" | "mobile" | "hebergeur" | "vpn" | "entreprise" | "education" | "public" | "inconnu";

export const CATEGORY_LABEL: Record<NetCategory, string> = {
  fai: "Opérateur (box, fibre)",
  mobile: "Réseau mobile (4G/5G)",
  hebergeur: "Hébergeur / cloud",
  vpn: "VPN / Tor",
  entreprise: "Réseau d'entreprise",
  education: "École / recherche",
  public: "Administration",
  inconnu: "Inconnu",
};

/** Catégories où une IP ne désigne jamais une entreprise précise : on s'arrête là. */
export const DEAD_END: NetCategory[] = ["mobile", "hebergeur", "vpn"];

/** Réseaux dont on connaît la nature mieux que les bases publiques. */
const KNOWN_ASN: Record<number, NetCategory> = {
  51207: "mobile", // Free Mobile
  // Opérateurs fixes + mobiles français : « fai » (le registre précise ensuite s'il s'agit d'un pool mobile)
  3215: "fai", 12322: "fai", 15557: "fai", 5410: "fai", 21502: "fai",
  // Passerelles de sécurité des grands comptes : on les laisse au registre (libellé « grand compte »)
  22616: "inconnu", 53813: "inconnu", 62044: "inconnu",
};

const NAME_RULES: [RegExp, NetCategory][] = [
  [/\bvpn\b|packethub|mullvad|surfshark|expressvpn|nordvpn|proton ?ag|private internet access|\bpia\b|windscribe|\btor\b/i, "vpn"],
  [/free ?mobile|lebara|lycamobile|\bmobile\b|cellular|\blte\b|\bgprs\b|\bumts\b|m[oó]vil|movel/i, "mobile"],
  [/amazon|aws|google|microsoft|azure|ovh|scaleway|online s\.?a\.?s|hetzner|digitalocean|linode|akamai|cloudflare|fastly|oracle|ionos|contabo|vultr|choopa|leaseweb|m247|datacamp|hosting|hoster|cloud|server|datacenter|data center|colo(cation)?\b|\bvps\b|\bcdn\b|ikoula|o2switch|gandi|infomaniak|hostinger|webaxys|alibaba|tencent|apple/i, "hebergeur"],
  [/universit|ecole|école|school|academ|research|renater|\bcnrs\b|inria|education/i, "education"],
  [/telecom|t[eé]l[eé]com|broadband|cable|\bdsl\b|fibre|fiber|\bisp\b|orange|\bsfr\b|bouygues|proxad|\bfree sas\b|free ?pro|freebox|iliad|numericable|vodafone|telefonica|deutsche telekom|proximus|swisscom|\bkpn\b|comcast|verizon|at&t|internet service|provedor|telecomunica/i, "fai"],
];

const PEERINGDB_TYPE: Record<string, NetCategory> = {
  "Cable/DSL/ISP": "fai",
  NSP: "fai",
  Content: "hebergeur",
  Enterprise: "entreprise",
  "Educational/Research": "education",
  Government: "public",
  "Non-Profit": "entreprise",
  "Route Server": "hebergeur",
  "Network Services": "hebergeur",
};

function categorize(asn: number, name: string, peeringTypes: string[]): NetCategory {
  if (KNOWN_ASN[asn]) return KNOWN_ASN[asn];
  // Le nom passe avant PeeringDB pour les VPN et le mobile (souvent déclarés « Content » ou « ISP »).
  for (const [re, cat] of NAME_RULES) if ((cat === "vpn" || cat === "mobile") && re.test(name)) return cat;
  for (const t of peeringTypes) if (PEERINGDB_TYPE[t]) return PEERINGDB_TYPE[t];
  for (const [re, cat] of NAME_RULES) if (re.test(name)) return cat;
  return "inconnu";
}

const SCHEMA = [
  `create table if not exists ip_asn (start_ip inet primary key, end_ip inet not null, asn bigint not null)`,
  `create table if not exists asn_info (
    asn bigint primary key, name text not null, country text, category text not null,
    peeringdb_type text, manual_category text, updated_at timestamptz not null default now()
  )`,
  `create table if not exists ip_lists (net cidr not null, kind text not null, source text not null, primary key (net, kind))`,
  `create index if not exists ip_lists_net on ip_lists using gist (net inet_ops)`,
  `create table if not exists rdap_cache (
    start_ip inet not null, end_ip inet not null, identity jsonb not null, fetched_at timestamptz not null default now(),
    primary key (start_ip, end_ip)
  )`,
  `create index if not exists rdap_cache_start on rdap_cache (start_ip)`,
  // Numéros de réseau sur 32 bits (au-delà de 2 147 483 647)
  `alter table ip_asn alter column asn type bigint`,
  `alter table asn_info alter column asn type bigint`,
  `create table if not exists ipbase_meta (key text primary key, value text not null, updated_at timestamptz not null default now())`,
];

type Sql = ReturnType<typeof neon<false, false>>;
const g = globalThis as unknown as { __ipbaseSql?: Sql | null; __ipbaseReady?: Promise<unknown> | null };
function db(): Sql | null {
  if (g.__ipbaseSql === undefined) g.__ipbaseSql = process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null;
  return g.__ipbaseSql;
}
async function ready(sql: Sql) {
  g.__ipbaseReady ??= (async () => { for (const q of SCHEMA) await sql.query(q); })().catch((e) => {
    g.__ipbaseReady = null;
    throw e;
  });
  return g.__ipbaseReady;
}

export interface NetworkInfo {
  category: NetCategory;
  asn: number | null;
  asName: string | null; // « Orange S.A. »
  country: string | null;
  list: string | null; // « tor », « vpn », « cloud » si l'IP est dans une liste
  listSource: string | null;
}

/** « FREE-MOBILE-AS - Free Mobile SAS » → « Free Mobile SAS » */
export function cleanAsName(raw: string): string {
  const i = raw.indexOf(" - ");
  // « AS3215 Orange », « OVH-TELECOM OVH » : le premier mot est le code technique du réseau.
  const name = i > 0 ? raw.slice(i + 3) : raw.replace(/^[A-Z0-9][A-Z0-9_-]*\s+(?=\S)/, "");
  return name.replace(/,?\s*(inc|ltd|llc|gmbh|s\.?a\.?s?|b\.?v\.?)\.?$/i, "").trim() || raw;
}

/** Couche 0 : nature du réseau d'une IP, d'après la base (null si la base n'est pas encore remplie). */
export async function networkOf(ip: string): Promise<NetworkInfo | null> {
  const sql = db();
  if (!sql || !ip) return null;
  await ready(sql);
  const [listed] = await sql.query(`select kind, source from ip_lists where net >>= $1::inet limit 1`, [ip]);
  const [range] = await sql.query(
    `select r.asn, r.end_ip >= $1::inet as inside, a.name, a.country, coalesce(a.manual_category, a.category) as category
     from (select asn, end_ip from ip_asn where start_ip <= $1::inet and family(start_ip) = family($1::inet)
           order by start_ip desc limit 1) r
     left join asn_info a on a.asn = r.asn`, [ip]);
  const asn = range?.inside && range.asn ? Number(range.asn) : null;
  if (!listed && !asn) return null;
  const category: NetCategory = listed
    ? listed.kind === "cloud" ? "hebergeur" : "vpn"
    : ((range.category as NetCategory) ?? "inconnu");
  return {
    category, asn, asName: asn && range.name ? cleanAsName(range.name) : null, country: range?.country ?? null,
    list: listed?.kind ?? null, listSource: listed?.source ?? null,
  };
}

/* ---------------- Cache permanent du registre (RDAP), par plage ---------------- */

export async function rdapCacheGet(ip: string, maxAgeDays = 30): Promise<IpIdentity | null> {
  const sql = db();
  if (!sql || !ip) return null;
  await ready(sql);
  const [r] = await sql.query(
    `select identity from rdap_cache where start_ip <= $1::inet and end_ip >= $1::inet and family(start_ip) = family($1::inet)
       and fetched_at > now() - make_interval(days => $2)
     order by start_ip desc limit 1`, [ip, maxAgeDays]);
  return (r?.identity as IpIdentity) ?? null;
}

export async function rdapCachePut(start: string | undefined, end: string | undefined, identity: IpIdentity) {
  const sql = db();
  if (!sql || !start || !end) return;
  await ready(sql);
  await sql.query(
    `insert into rdap_cache (start_ip, end_ip, identity) values ($1::inet, $2::inet, $3::jsonb)
     on conflict (start_ip, end_ip) do update set identity = excluded.identity, fetched_at = now()`,
    [start, end, JSON.stringify(identity)]);
}

/* ---------------- Mise à jour depuis les sources publiques ---------------- */

const SOURCES = {
  iptoasn: "https://iptoasn.com/data/ip2asn-combined.tsv.gz",
  peeringdb: "https://www.peeringdb.com/api/net?fields=asn,name,info_types,info_type",
  aws: "https://ip-ranges.amazonaws.com/ip-ranges.json",
  gcp: "https://www.gstatic.com/ipranges/cloud.json",
  cloudflare4: "https://www.cloudflare.com/ips-v4",
  cloudflare6: "https://www.cloudflare.com/ips-v6",
  tor: "https://check.torproject.org/torbulkexitlist",
  vpn: "https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/vpn/ipv4.txt",
};

const UA = { "user-agent": "RadarProspects/1.0 (base IP)" };
async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000), cache: "no-store" });
  if (!res.ok) throw new Error(`${new URL(url).host} : HTTP ${res.status}`);
  return res.text();
}

async function setMeta(sql: Sql, key: string, value: string) {
  await sql.query(`insert into ipbase_meta (key, value) values ($1, $2)
    on conflict (key) do update set value = excluded.value, updated_at = now()`, [key, value]);
}

const CIDR = /^[0-9a-f:.]+\/\d{1,3}$/i;

/** Listes (cloud, Tor, VPN) : petites, remplacées en une fois. */
export async function refreshLists(): Promise<Record<string, number | string>> {
  const sql = db();
  if (!sql) throw new Error("Pas de base de données configurée.");
  await ready(sql);
  const report: Record<string, number | string> = {};
  const lists: { kind: string; source: string; load: () => Promise<string[]> }[] = [
    { kind: "cloud", source: "AWS", load: async () => {
      const j = JSON.parse(await getText(SOURCES.aws)) as { prefixes: { ip_prefix: string }[]; ipv6_prefixes: { ipv6_prefix: string }[] };
      return [...j.prefixes.map((p) => p.ip_prefix), ...j.ipv6_prefixes.map((p) => p.ipv6_prefix)];
    } },
    { kind: "cloud", source: "Google Cloud", load: async () => {
      const j = JSON.parse(await getText(SOURCES.gcp)) as { prefixes: { ipv4Prefix?: string; ipv6Prefix?: string }[] };
      return j.prefixes.map((p) => p.ipv4Prefix || p.ipv6Prefix || "");
    } },
    { kind: "cloud", source: "Cloudflare", load: async () =>
      `${await getText(SOURCES.cloudflare4)}\n${await getText(SOURCES.cloudflare6)}`.split(/\s+/) },
    { kind: "tor", source: "Tor Project", load: async () =>
      (await getText(SOURCES.tor)).split(/\s+/).filter(Boolean).map((ip) => (ip.includes(":") ? `${ip}/128` : `${ip}/32`)) },
    { kind: "vpn", source: "X4BNet lists_vpn", load: async () => (await getText(SOURCES.vpn)).split(/\s+/) },
  ];
  for (const l of lists) {
    try {
      const nets = [...new Set((await l.load()).map((s) => s.trim()).filter((s) => CIDR.test(s)))];
      if (!nets.length) throw new Error("liste vide");
      // Remplacement de la liste de cette source (données de référence, pas l'historique du Radar).
      await sql.transaction([
        sql.query(`delete from ip_lists where source = $1`, [l.source]),
        sql.query(`insert into ip_lists (net, kind, source) select n::cidr, $2, $3 from unnest($1::text[]) n
                   on conflict (net, kind) do update set source = excluded.source`, [nets, l.kind, l.source]),
      ]);
      report[l.source] = nets.length;
    } catch (e) {
      report[l.source] = `erreur : ${(e as Error).message}`;
    }
  }
  await setMeta(sql, "lists_updated", new Date().toISOString());
  return report;
}

/** PeeringDB : type de chaque réseau. Met à jour asn_info (catégorie) sans toucher aux choix manuels. */
export async function refreshPeeringDb(): Promise<number> {
  const sql = db();
  if (!sql) throw new Error("Pas de base de données configurée.");
  await ready(sql);
  const j = JSON.parse(await getText(SOURCES.peeringdb)) as { data: { asn: number; name: string; info_types?: string[]; info_type?: string }[] };
  const rows = j.data.filter((n) => n.asn > 0);
  const asns = rows.map((n) => n.asn);
  const names = rows.map((n) => n.name);
  const types = rows.map((n) => (n.info_types?.length ? n.info_types : n.info_type ? [n.info_type] : []).join("|"));
  const cats = rows.map((n, i) => categorize(n.asn, n.name, types[i] ? types[i].split("|") : []));
  for (let i = 0; i < rows.length; i += 5000) {
    await sql.query(
      `insert into asn_info (asn, name, category, peeringdb_type)
       select * from unnest($1::bigint[], $2::text[], $3::text[], $4::text[])
       on conflict (asn) do update set peeringdb_type = excluded.peeringdb_type, category = excluded.category, updated_at = now()`,
      [asns.slice(i, i + 5000), names.slice(i, i + 5000), cats.slice(i, i + 5000), types.slice(i, i + 5000)]);
  }
  await setMeta(sql, "peeringdb_updated", new Date().toISOString());
  return rows.length;
}

/**
 * iptoasn : ~600 000 plages. Importées en plusieurs parties (une requête chacune, pour tenir
 * dans le temps d'exécution d'une fonction) dans une table temporaire, échangée à la fin.
 */
export const ASN_PARTS = 4;
export async function refreshAsnPart(part: number): Promise<{ part: number; rows: number; done: boolean }> {
  const sql = db();
  if (!sql) throw new Error("Pas de base de données configurée.");
  await ready(sql);
  if (part === 0) {
    await sql.query(`drop table if exists ip_asn_next`);
    await sql.query(`create table ip_asn_next (start_ip inet primary key, end_ip inet not null, asn bigint not null)`);
  }
  const res = await fetch(SOURCES.iptoasn, { headers: UA, signal: AbortSignal.timeout(120000), cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`iptoasn.com : HTTP ${res.status}`);
  const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
  const lines = text.split("\n").filter((l) => l && !/\t0\t/.test(l)); // « Not routed » écarté
  const size = Math.ceil(lines.length / ASN_PARTS);
  const slice = lines.slice(part * size, (part + 1) * size);

  const starts: string[] = [], ends: string[] = [], asns: number[] = [];
  const owners = new Map<number, [string, string]>();
  for (const l of slice) {
    const [start, end, asn, country, owner] = l.split("\t");
    const n = Number(asn);
    if (!start || !end || !n) continue;
    starts.push(start); ends.push(end); asns.push(n);
    if (!owners.has(n)) owners.set(n, [owner || `AS${n}`, country && country !== "None" ? country : ""]);
  }
  for (let i = 0; i < starts.length; i += 20000) {
    await sql.query(
      `insert into ip_asn_next (start_ip, end_ip, asn) select s::inet, e::inet, a from unnest($1::text[], $2::text[], $3::bigint[]) as t(s, e, a)
       on conflict (start_ip) do nothing`,
      [starts.slice(i, i + 20000), ends.slice(i, i + 20000), asns.slice(i, i + 20000)]);
  }
  // Propriétaires des réseaux (nom et pays) ; la catégorie vient de PeeringDB si elle existe déjà.
  const ownerList = [...owners];
  for (let i = 0; i < ownerList.length; i += 5000) {
    const chunk = ownerList.slice(i, i + 5000);
    await sql.query(
      `insert into asn_info (asn, name, country, category)
       select * from unnest($1::bigint[], $2::text[], $3::text[], $4::text[])
       on conflict (asn) do update set name = excluded.name, country = nullif(excluded.country, ''),
         category = case when asn_info.peeringdb_type is null or asn_info.peeringdb_type = '' then excluded.category else asn_info.category end,
         updated_at = now()`,
      [chunk.map(([a]) => a), chunk.map(([, [o]]) => o), chunk.map(([, [, c]]) => c),
        chunk.map(([a, [o]]) => categorize(a, o, []))]);
  }
  const done = part >= ASN_PARTS - 1;
  if (done) {
    await sql.transaction([
      sql.query(`drop table if exists ip_asn_old`),
      sql.query(`alter table ip_asn rename to ip_asn_old`),
      sql.query(`alter index if exists ip_asn_pkey rename to ip_asn_old_pkey`),
      sql.query(`alter table ip_asn_next rename to ip_asn`),
      sql.query(`alter index ip_asn_next_pkey rename to ip_asn_pkey`),
      sql.query(`drop table ip_asn_old`),
    ]);
    await setMeta(sql, "iptoasn_updated", new Date().toISOString());
  }
  return { part, rows: starts.length, done };
}

/** Catégorie choisie à la main pour un réseau (prioritaire sur les sources publiques). */
export async function setAsnCategory(asn: number, category: NetCategory | null) {
  const sql = db();
  if (!sql) return;
  await ready(sql);
  await sql.query(`update asn_info set manual_category = $2, updated_at = now() where asn = $1`, [asn, category]);
}

export async function ipbaseStats() {
  const sql = db();
  if (!sql) return null;
  await ready(sql);
  const [counts] = await sql.query(`select
      (select count(*) from ip_asn)::int as ranges,
      (select count(*) from asn_info)::int as networks,
      (select count(*) from asn_info where peeringdb_type is not null and peeringdb_type <> '')::int as typed,
      (select count(*) from ip_lists)::int as listed,
      (select count(*) from rdap_cache)::int as rdap`);
  const meta = await sql.query(`select key, value from ipbase_meta`);
  const lists = await sql.query(`select source, kind, count(*)::int n from ip_lists group by 1, 2 order by 1`);
  return { ...counts, meta: Object.fromEntries(meta.map((m) => [m.key, m.value])), lists };
}
