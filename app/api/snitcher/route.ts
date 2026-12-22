import { NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { snitcherConfigured, syncSnitcher } from "@/lib/snitcher";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  return NextResponse.json({
    configured: snitcherConfigured(),
    lastSync: snitcherConfigured() ? await getStore().getSetting("snitcher_last_sync") : null,
  });
}

/** « Synchroniser maintenant » : lit les visites Snitcher (lecture seule) et nomme les anonymes correspondants. */
export async function POST() {
  if (!snitcherConfigured()) return NextResponse.json({ error: "Jeton Snitcher non configuré (SNITCHER_API_TOKEN)." }, { status: 503 });
  try {
    return NextResponse.json(await syncSnitcher());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
