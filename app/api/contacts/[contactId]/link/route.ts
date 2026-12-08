import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ contactId: string }> };

/**
 * Lien suivi personnel d'un contact : https://www.snapdesk.co/?rdr=<jeton>.
 * Quand il l'ouvre, le tag reconnaît la personne et rattache sa navigation (et son navigateur
 * pour la suite) à son entreprise dans le Radar.
 */
export async function POST(req: NextRequest, ctx: Ctx) {
  const { contactId } = await ctx.params;
  const token = await getStore().contactLinkToken(contactId);
  if (!token) return NextResponse.json({ error: "Contact introuvable" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { url?: string };
  let target: URL;
  try {
    target = new URL(body.url || process.env.SITE_URL || "https://www.snapdesk.co/");
  } catch {
    target = new URL(process.env.SITE_URL || "https://www.snapdesk.co/");
  }
  target.searchParams.set("rdr", token);
  return NextResponse.json({ token, url: target.href });
}
