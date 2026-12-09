import { NextRequest, NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { ASN_PARTS, ipbaseStats, networkOf, rdapCacheGet, refreshAsnPart, refreshLists, refreshPeeringDb, CATEGORY_LABEL, type NetCategory } from "@/lib/ipbase";
import { identifyIp } from "@/lib/enrich";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Couche qui a identifié la visite, en clair. */
function layer(resolvedBy: string, identified: boolean, category: string | null): string {
  if (identified) {
    if (/^hubspot$/.test(resolvedBy)) return "Cookie HubSpot (contact connu)";
    if (/historique/.test(resolvedBy)) return "Navigateur déjà reconnu";
    if (/IP apprise/.test(resolvedBy)) return "IP apprise (table maison)";
    if (/client opérateur/.test(resolvedBy)) return "Registre RIPE : ligne pro d'un opérateur";
    if (/DNS/.test(resolvedBy)) return "DNS inverse";
    if (/rdap|registre/.test(resolvedBy)) return "Registre RIPE : plage de l'entreprise";
    return `Autre (${resolvedBy})`;
  }
  return `Non identifié : ${CATEGORY_LABEL[(category as NetCategory) ?? "inconnu"] ?? category ?? "inconnu"}`;
}

export async function GET(req: NextRequest) {
  const ip = req.nextUrl.searchParams.get("ip")?.trim();
  if (ip) {
    if (!/^[0-9a-f:.]{3,64}$/i.test(ip)) return NextResponse.json({ error: "Adresse IP invalide" }, { status: 400 });
    const [net, cached, learned] = await Promise.all([
      networkOf(ip).catch(() => null), rdapCacheGet(ip).catch(() => null), getStore().companyForIp(ip).catch(() => null),
    ]);
    const result = await identifyIp(ip);
    return NextResponse.json({ ip, net, cached: !!cached, learned, result });
  }
  const stats = await ipbaseStats();
  let measure: { layer: string; identified: boolean; visits: number }[] = [];
  if (process.env.DATABASE_URL) {
    const sql = neon(process.env.DATABASE_URL);
    const rows = await sql.query(
      `select p.resolved_by, p.net_category, not c.is_isp as identified, count(*)::int n
       from pageviews p join companies c on c.id = p.company_id
       where p.ts > now() - interval '7 days' and p.resolved_by is not null group by 1, 2, 3`).catch(() => []);
    const m = new Map<string, { layer: string; identified: boolean; visits: number }>();
    for (const r of rows) {
      const l = layer(r.resolved_by, r.identified, r.net_category);
      const cur = m.get(l) ?? { layer: l, identified: r.identified, visits: 0 };
      cur.visits += r.n;
      m.set(l, cur);
    }
    measure = [...m.values()].sort((a, b) => Number(b.identified) - Number(a.identified) || b.visits - a.visits);
  }
  return NextResponse.json({ stats, measure, parts: ASN_PARTS });
}

/** Mise à jour depuis les sources publiques : { what: "lists" | "peeringdb" | "asn", part } */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { what?: string; part?: number };
  try {
    if (body.what === "lists") return NextResponse.json({ ok: true, report: await refreshLists() });
    if (body.what === "peeringdb") return NextResponse.json({ ok: true, networks: await refreshPeeringDb() });
    if (body.what === "asn") {
      const part = Math.max(0, Math.min(ASN_PARTS - 1, Number(body.part) || 0));
      return NextResponse.json({ ok: true, ...(await refreshAsnPart(part)) });
    }
    return NextResponse.json({ error: "Que faut-il mettre à jour ?" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
