import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { ApolloError, revealPerson } from "@/lib/apollo";

export const dynamic = "force-dynamic";

/**
 * « Go » : révèle l'e-mail des personnes choisies (consomme des crédits Apollo) et les ajoute
 * aux contacts de la fiche dans le Radar. Rien n'est écrit dans HubSpot.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { companyId?: string; ids?: string[] };
  const store = getStore();
  const found = body.companyId ? await store.getCompany(body.companyId) : null;
  if (!found) return NextResponse.json({ error: "Entreprise introuvable" }, { status: 404 });
  const ids = (body.ids ?? []).map(String).slice(0, 25);
  const existing = await store.listContacts(found.company.id);
  const added = [];
  const skipped: string[] = [];
  for (const id of ids) {
    try {
      const p = await revealPerson(id);
      if (!p) { skipped.push(id); continue; }
      const email = (p.email || "").toLowerCase();
      if (existing.some((c) => (email && c.email.toLowerCase() === email) || c.name.toLowerCase() === p.name.toLowerCase())) {
        skipped.push(p.name);
        continue;
      }
      const contact = await store.createContact(found.company.id, {
        name: p.name, jobtitle: p.title ?? "", email: p.email ?? "", phone: p.phone ?? "", linkedin: p.linkedin ?? "",
        notes: `Trouvé via Apollo le ${new Date().toLocaleDateString("fr-FR")}${p.emailStatus ? ` (e-mail : ${p.emailStatus})` : ""}.`,
      });
      existing.push(contact);
      added.push(contact);
    } catch (e) {
      const status = e instanceof ApolloError ? e.status : 502;
      return NextResponse.json({ error: (e as Error).message, added }, { status: status >= 400 ? status : 502 });
    }
  }
  return NextResponse.json({ added, skipped });
}
