import { getStore } from "@/lib/db";
import { parisNow, sendDigest } from "@/lib/digest";

export const dynamic = "force-dynamic";

/**
 * Appelé par Vercel à 7 h et 8 h UTC (vercel.json) : seul l'appel qui tombe à 9 h heure de Paris envoie
 * (hiver comme été). Protégé par CRON_SECRET.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const { day, hour } = parisNow();
  if (hour !== 9 && !new URL(req.url).searchParams.has("force")) return Response.json({ skipped: `il est ${hour} h à Paris`, day });
  if (!(await getStore().claimDigest(day))) return Response.json({ skipped: "déjà envoyé aujourd'hui", day });
  try {
    return Response.json({ sent: true, day, ...(await sendDigest()) });
  } catch (e) {
    await getStore().releaseDigest(day);
    console.error("[radar] récapitulatif", (e as Error).message);
    return Response.json({ sent: false, error: (e as Error).message }, { status: 500 });
  }
}
