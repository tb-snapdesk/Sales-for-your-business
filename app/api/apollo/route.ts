import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { apolloConfigured, DEFAULT_TITLES } from "@/lib/apollo";

export const dynamic = "force-dynamic";

/** Entreprises identifiées sur la période, candidates à une recherche Apollo. Aucun appel à Apollo ici. */
export async function GET(req: NextRequest) {
  const days = Math.min(90, Math.max(1, Number(req.nextUrl.searchParams.get("days")) || 7));
  const since = Date.now() - days * 86_400_000;
  const companies = (await getStore().listCompanies({ includeIsp: false }))
    .filter((c) => new Date(c.lastSeen).getTime() >= since && !/^(snapdesk|personne-|contact-)/.test(c.id))
    .sort((a, b) => b.score - a.score);
  // Seules les entreprises confirmées (preuve directe) sont proposées à la recherche.
  const certain = new Set((await getStore().listVisitors()).filter((v) => v.proof === "certain").map((v) => v.companyId));
  return NextResponse.json({ configured: apolloConfigured(), days, defaultTitles: DEFAULT_TITLES,
    companies: companies.filter((c) => certain.has(c.id)), unconfirmed: companies.filter((c) => !certain.has(c.id)).length });
}
