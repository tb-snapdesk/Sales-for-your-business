import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { radarPropsFor } from "@/lib/hubspot";
import { appUrl, hubspot, hubspotErrorMessage } from "@/lib/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Met à jour chaque jour les champs "Radar" (score, visites, dernière visite…) de toutes
 * les entreprises liées à HubSpot. Appelé par la tâche planifiée Vercel (vercel.json),
 * qui envoie automatiquement "Authorization: Bearer CRON_SECRET".
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "non autorisé" }, { status: 401 });
  }
  const hs = hubspot();
  if (!hs) return NextResponse.json({ error: "HubSpot n'est pas configuré" }, { status: 400 });

  const linked = (await getStore().listCompanies({ includeIsp: false })).filter((c) => c.hubspotId);
  try {
    await hs.updateRadar(linked.map((c) => ({ id: c.hubspotId!, props: radarPropsFor(c, appUrl(req)) })));
    return NextResponse.json({ ok: true, synced: linked.length });
  } catch (e) {
    return NextResponse.json({ error: hubspotErrorMessage(e) }, { status: 502 });
  }
}
