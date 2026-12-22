import { after } from "next/server";
import { getStore } from "@/lib/db";
import { leadfeederConfigured, syncLeadfeederIfStale } from "@/lib/leadfeeder";
import { snitcherConfigured, syncSnitcherIfStale } from "@/lib/snitcher";

export const dynamic = "force-dynamic";

const MIN_ANON_PAGES = 3;

export async function GET() {
  const store = getStore();
  // Leadfeeder branché : synchronisation en arrière-plan (au plus toutes les 30 min).
  if (leadfeederConfigured()) after(syncLeadfeederIfStale);
  if (snitcherConfigured()) after(syncSnitcherIfStale);
  const all = await store.listVisitors();
  // Un anonyme qui a vu moins de 3 pages n'a pas de fiche : il est seulement compté. Rien n'est effacé.
  const visitors = all.filter((v) => !v.isIsp || v.pageviews >= MIN_ANON_PAGES || v.stageManual || !!v.ipHint?.person);
  const traffic = {
    visitors: all.length,
    pageviews: all.reduce((n, v) => n + v.pageviews, 0),
    hidden: all.length - visitors.length,
    minPages: MIN_ANON_PAGES,
  };
  return Response.json({ visitors, traffic, mode: store.mode, leadfeeder: leadfeederConfigured(), snitcher: snitcherConfigured() });
}
