import { NextRequest, NextResponse } from "next/server";
import { companyProof, getStore } from "@/lib/db";
import { ApolloError, searchPeople } from "@/lib/apollo";

export const dynamic = "force-dynamic";

/** Recherche des décideurs d'une entreprise dans Apollo : gratuite (0 crédit). */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { companyId?: string; titles?: string[] };
  const found = body.companyId ? await getStore().getCompany(body.companyId) : null;
  if (!found) return NextResponse.json({ error: "Entreprise introuvable" }, { status: 404 });
  const pr = await companyProof(found.company.id);
  if (pr.proof !== "certain") {
    return NextResponse.json({ error: `Recherche Apollo bloquée : l'entreprise n'est pas confirmée. ${pr.why}` }, { status: 403 });
  }
  const domain = found.company.domain;
  if (!domain) return NextResponse.json({ error: "Site web de l'entreprise inconnu : renseignez-le sur sa fiche." }, { status: 400 });
  const titles = (body.titles ?? []).map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
  try {
    return NextResponse.json(await searchPeople(domain, titles));
  } catch (e) {
    const status = e instanceof ApolloError ? e.status : 502;
    return NextResponse.json({ error: (e as Error).message }, { status: status >= 400 ? status : 502 });
  }
}
