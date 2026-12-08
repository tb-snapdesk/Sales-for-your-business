import { NextRequest, NextResponse } from "next/server";
import { cleanContact, getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Contacts d'une entreprise (stockés dans le Radar uniquement). */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  return NextResponse.json({ contacts: await getStore().listContacts(id) });
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const store = getStore();
  if (!(await store.getCompany(id))) return NextResponse.json({ error: "Entreprise introuvable" }, { status: 404 });
  const input = cleanContact((await req.json().catch(() => ({}))) as Record<string, unknown>);
  if (!input.name) return NextResponse.json({ error: "Le nom du contact est obligatoire." }, { status: 400 });

  // Pas de doublon : même fiche HubSpot ou même e-mail dans la même entreprise
  const existing = await store.listContacts(id);
  const dup = existing.find(
    (c) => (input.hubspotId && c.hubspotId === input.hubspotId) || (input.email && c.email.toLowerCase() === input.email.toLowerCase()),
  );
  if (dup) return NextResponse.json({ error: `${dup.name} est déjà dans les contacts du Radar.`, contact: dup }, { status: 409 });

  const contact = await store.createContact(id, { ...input, name: input.name });
  return NextResponse.json({ contact }, { status: 201 });
}
