import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { companyIdentity, enrich, personFromEmail } from "@/lib/identify";

export const dynamic = "force-dynamic";

/**
 * Nommer une adresse IP à la main : « cette IP, c'est l'entreprise X (et la personne Y) ».
 * Toutes les visites venues de cette IP passent sous ce nom, et les suivantes aussi.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const s = (v: unknown, max = 160) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const ip = s(body.ip, 64);
  const company = s(body.company);
  const person = s(body.person);
  const email = s(body.email).toLowerCase();
  if (!/^[0-9a-f:.]{3,64}$/i.test(ip)) return NextResponse.json({ error: "Adresse IP invalide" }, { status: 400 });
  if (!company && !email) return NextResponse.json({ error: "Indiquez au moins l'entreprise ou l'e-mail." }, { status: 400 });

  const store = getStore();
  let identity;
  let personName = person || null;
  if (email) {
    const r = await personFromEmail(email, person);
    identity = r.identity;
    personName = r.contact.name;
  } else {
    identity = await companyIdentity(company, null);
    await store.ensureCompany(identity);
    if (person) {
      const existing = await store.listContacts(identity.key);
      if (!existing.some((c) => c.name.toLowerCase() === person.toLowerCase())) {
        await store.createContact(identity.key, { name: person, notes: "Ajouté en nommant une adresse IP." });
      }
    }
  }
  await store.learnIp(ip, identity.key, "nommée à la main", personName, true);
  const moved = await store.reattributeIp(identity.key, ip, null);
  if (await store.needsEnrichment(identity.key)) await enrich(identity);
  return NextResponse.json({ companyId: identity.key, name: identity.name, moved });
}
