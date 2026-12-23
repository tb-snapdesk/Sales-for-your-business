import { connect, type Sql } from "./sql";
import { SCHEMA } from "./db";
import { SCHEMA as IP_SCHEMA } from "./ipbase";

/**
 * Recopie l'historique de Neon (DATABASE_URL) dans Supabase (SUPABASE_DATABASE_URL).
 * Lecture seule côté Neon : rien n'y est modifié ni effacé.
 * Côté Supabase : on ajoute seulement ce qui manque, rien n'est supprimé ; une fiche déjà présente
 * n'est complétée que sur ses champs vides. Relancer l'import ne crée pas de doublon.
 * La base d'adresses IP issue des sources publiques (ip_asn, asn_info, ip_lists) n'est pas copiée :
 * elle reste dans Neon, où le Radar la lit.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export const importConfigured = () =>
  !!process.env.SUPABASE_DATABASE_URL?.trim() && /\.neon\.tech/i.test(process.env.DATABASE_URL || "");

const src = () => connect(process.env.DATABASE_URL!.trim())!;
const dst = () => connect(process.env.SUPABASE_DATABASE_URL!.trim())!;

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : "");
const colsOf = (rows: Row[], skip: string[] = []) => (rows[0] ? Object.keys(rows[0]).filter((c) => !skip.includes(c)) : []);
const count = async (db: Sql, t: string) => Number((await db.query(`select count(*)::int n from ${t}`))[0].n);

async function insertBatch(db: Sql, table: string, cols: string[], rows: Row[], suffix = "") {
  if (!cols.length) return;
  for (let i = 0; i < rows.length; i += 200) {
    const params: unknown[] = [];
    const values = rows.slice(i, i + 200).map(
      (r) => `(${cols.map((c) => { params.push(r[c] ?? null); return `$${params.length}`; }).join(",")})`,
    );
    await db.query(`insert into ${table} (${cols.join(",")}) values ${values.join(",")} ${suffix}`, params);
  }
}

const TABLES = ["companies", "pageviews", "contacts", "activities", "visitor_stages", "ip_names"];

export async function previewImport() {
  const s = src(), d = dst();
  const out: Record<string, { neon: number; supabase: number }> = {};
  for (const t of TABLES) out[t] = { neon: await count(s, t), supabase: await count(d, t).catch(() => 0) };
  return out;
}

export async function runImport() {
  const s = src(), d = dst();
  for (const q of SCHEMA) await d.query(q);
  const before: Record<string, number> = {};
  for (const t of TABLES) before[t] = await count(d, t);

  // 1. Entreprises : ajoutées si absentes ; sinon champs vides complétés, dates élargies, statut gardé s'il a été changé.
  const companies = await s.query(`select * from companies`);
  const cCols = colsOf(companies);
  const textCols = cCols.filter((c) => !["id", "first_seen", "last_seen", "status", "is_isp", "enriched_at"].includes(c));
  await insertBatch(d, "companies", cCols, companies, `on conflict (id) do update set ${[
    ...textCols.map((c) => `${c} = coalesce(nullif(companies.${c}, ''), excluded.${c})`),
    `enriched_at = coalesce(companies.enriched_at, excluded.enriched_at)`,
    `first_seen = least(companies.first_seen, excluded.first_seen)`,
    `last_seen = greatest(companies.last_seen, excluded.last_seen)`,
    `status = case when companies.status = 'nouveau' then excluded.status else companies.status end`,
  ].join(", ")}`);

  // 2. Pages vues : nouvel identifiant côté Supabase, sans doublon (même entreprise, visiteur, page, instant).
  const pvKey = (r: Row) => `${r.company_id}|${r.visitor_id}|${r.url}|${iso(r.ts)}`;
  const pvs = await s.query(`select * from pageviews order by ts`);
  const havePv = new Set((await d.query(`select company_id, visitor_id, url, ts from pageviews`)).map(pvKey));
  await insertBatch(d, "pageviews", colsOf(pvs, ["id"]), pvs.filter((r) => !havePv.has(pvKey(r))));

  // 3. Contacts (nouvel identifiant), puis échanges rattachés au bon contact.
  const cKey = (r: Row) => `${r.company_id}|${r.name}|${r.email}`;
  const contacts = await s.query(`select * from contacts order by id`);
  const haveC = new Set((await d.query(`select company_id, name, email from contacts`)).map(cKey));
  await insertBatch(d, "contacts", colsOf(contacts, ["id"]), contacts.filter((r) => !haveC.has(cKey(r))));
  const dstIds = new Map((await d.query(`select id, company_id, name, email from contacts`)).map((r) => [cKey(r), String(r.id)]));
  const idMap = new Map(contacts.map((r) => [String(r.id), dstIds.get(cKey(r)) ?? null]));

  const aKey = (r: Row) => `${r.company_id}|${r.type}|${r.body}|${iso(r.created_at)}`;
  const acts = await s.query(`select * from activities order by id`);
  const haveA = new Set((await d.query(`select company_id, type, body, created_at from activities`)).map(aKey));
  await insertBatch(d, "activities", colsOf(acts, ["id"]), acts
    .filter((r) => !haveA.has(aKey(r)))
    .map((r) => ({ ...r, contact_id: r.contact_id ? idMap.get(String(r.contact_id)) ?? null : null })));

  // 4. Tables à clé naturelle : la version la plus récente gagne, rien n'est écrasé par plus ancien.
  const stages = await s.query(`select * from visitor_stages`);
  await insertBatch(d, "visitor_stages", colsOf(stages), stages,
    `on conflict (key) do update set stage = excluded.stage, updated_at = excluded.updated_at where excluded.updated_at > visitor_stages.updated_at`);
  const ipn = await s.query(`select * from ip_names`);
  await insertBatch(d, "ip_names", colsOf(ipn), ipn, `on conflict (ip) do nothing`);
  for (const t of ["digests"]) {
    const rows = await s.query(`select * from ${t}`).catch(() => [] as Row[]);
    await insertBatch(d, t, colsOf(rows), rows, `on conflict do nothing`).catch(() => {});
  }

  const added: Record<string, number> = {};
  for (const t of TABLES) added[t] = (await count(d, t)) - before[t];
  return added;
}

/* ------------------------------------------------------------------ */
/* Base d'adresses IP et réglages : grosses tables copiées par         */
/* morceaux, chaque appel reprend là où le précédent s'est arrêté.     */
/* ------------------------------------------------------------------ */

type BigTable = { table: string; key: string; cols: [string, string][]; conflict: string; page: number };
const BIG: BigTable[] = [
  { table: "ip_asn", key: "start_ip", page: 20000, cols: [["start_ip", "inet"], ["end_ip", "inet"], ["asn", "bigint"]], conflict: "on conflict (start_ip) do nothing" },
  { table: "asn_info", key: "asn", page: 20000, cols: [["asn", "bigint"], ["name", "text"], ["country", "text"], ["category", "text"], ["peeringdb_type", "text"], ["manual_category", "text"], ["updated_at", "timestamptz"]], conflict: "on conflict (asn) do nothing" },
  // Clé double (net, kind) : lue en une seule fois.
  { table: "ip_lists", key: "net", page: 100000, cols: [["net", "cidr"], ["kind", "text"], ["source", "text"]], conflict: "on conflict do nothing" },
  { table: "ipbase_meta", key: "key", page: 1000, cols: [["key", "text"], ["value", "text"], ["updated_at", "timestamptz"]], conflict: "on conflict (key) do nothing" },
  { table: "settings", key: "key", page: 1000, cols: [["key", "text"], ["value", "text"], ["updated_at", "timestamptz"]], conflict: "on conflict (key) do nothing" },
];

export async function previewIpBase() {
  const s = src(), d = dst();
  const out: Record<string, { neon: number; supabase: number }> = {};
  for (const b of BIG) out[b.table] = { neon: await count(s, b.table), supabase: await count(d, b.table).catch(() => 0) };
  return out;
}

/** Copie la table n° `step` à partir de la clé `after` pendant ~40 s ; renvoie où reprendre. */
export async function importIpBaseStep(step: number, after: string | null) {
  const s = src(), d = dst();
  for (const q of [...SCHEMA, ...IP_SCHEMA]) await d.query(q);
  const started = Date.now();
  let copied = 0;
  while (step < BIG.length && Date.now() - started < 40_000) {
    const b = BIG[step];
    const names = b.cols.map(([c]) => c);
    const rows = await s.query(
      `select ${names.map((c) => `${c}::text as ${c}`).join(", ")} from ${b.table}
       ${after === null ? "" : `where ${b.key} > $1::${b.cols[0][1]}`} order by ${b.table}.${b.key} limit ${b.page}`,
      after === null ? [] : [after],
    );
    if (rows.length)
      await d.query(
        `insert into ${b.table} (${names.join(",")})
         select ${b.cols.map(([c, t]) => `${c}::${t}`).join(", ")}
         from unnest(${names.map((_, i) => `$${i + 1}::text[]`).join(", ")}) as t(${names.join(",")})
         ${b.conflict}`,
        names.map((c) => rows.map((r) => r[c])),
      );
    copied += rows.length;
    if (rows.length < b.page) { step++; after = null; }
    else after = rows[rows.length - 1][b.key];
  }
  return { step, after, copied, done: step >= BIG.length, table: BIG[step]?.table ?? null };
}
