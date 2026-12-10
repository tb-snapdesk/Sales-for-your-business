import { NextRequest } from "next/server";
import { getStore } from "@/lib/db";
import { searchEntreprises, searchTerm, verifiedEntreprise } from "@/lib/entreprises";

export const dynamic = "force-dynamic";

/** Données publiques (SIREN, effectif, dirigeants) de l'entreprise : lecture seule, rien n'est enregistré. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const found = await getStore().getCompany(id);
  if (!found) return Response.json({ error: "Entreprise introuvable" }, { status: 404 });
  const q = req.nextUrl.searchParams.get("q") || searchTerm(found.company.name, found.company.domain);
  try {
    const results = await searchEntreprises(q);
    return Response.json({ q, results, verified: verifiedEntreprise(results, found.company.name)?.siren ?? null });
  } catch (e) {
    return Response.json({ q, results: [], error: (e as Error).message }, { status: 502 });
  }
}
