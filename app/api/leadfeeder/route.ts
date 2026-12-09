import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { leadfeederConfigured, syncLeadfeeder } from "@/lib/leadfeeder";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  return NextResponse.json({
    configured: leadfeederConfigured(),
    lastSync: leadfeederConfigured() ? await getStore().getSetting("leadfeeder_last_sync") : null,
  });
}

/** « Synchroniser maintenant » : lit les visites Leadfeeder des 7 derniers jours (lecture seule). */
export async function POST() {
  if (!leadfeederConfigured()) return NextResponse.json({ error: "Clé Leadfeeder non configurée (LEADFEEDER_API_KEY)." }, { status: 503 });
  try {
    return NextResponse.json(await syncLeadfeeder(7));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
