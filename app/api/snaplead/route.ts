import { NextRequest, NextResponse } from "next/server";
import { createPackage, snapLeads } from "@/lib/snaplead";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Adresses prêtes, entreprises à compléter avec Apollo, packages déjà faits. */
export async function GET() {
  try {
    return NextResponse.json(await snapLeads());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

/** Crée un package (enregistré dans le Radar, jamais dans HubSpot). */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { name?: string; emails?: string[] };
  try {
    return NextResponse.json(await createPackage(String(body.name ?? ""), (body.emails ?? []).map(String)));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
