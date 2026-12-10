import { NextRequest, NextResponse, after } from "next/server";
import { isBot } from "@/lib/enrich";
import { declared } from "@/lib/identify";

export const dynamic = "force-dynamic";

/**
 * Lien relais pour les boutons des e-mails : /r?rk=<identifiant du contact HubSpot>&to=<lien de destination>
 * Hors HubSpot (Mailjet, autre outil d'envoi) : /r?em=<e-mail du destinataire>&to=<lien de destination>
 * Note qui a cliqué et depuis quelle adresse IP, puis redirige aussitôt vers la destination (présentation
 * HubSpot, page du site). Le lien de destination se colle tel quel après « to= ». HubSpot est seulement lu.
 */
const ALLOWED = /(^|\.)(hubspotdocuments\.com|hubs\.ly|hubspot\.com|hs-sites\.com|hubspotusercontent[\w-]*\.net|snapdesk\.co)$/i;
const FALLBACK = "https://www.snapdesk.co";

export function GET(req: NextRequest) {
  // Tout ce qui suit « to= » est la destination, même si elle contient elle-même des « ? » et des « & ».
  const raw = req.url;
  const i = raw.indexOf("to=");
  let to = i > -1 ? raw.slice(i + 3) : "";
  if (/^https?%3A/i.test(to)) { try { to = decodeURIComponent(to); } catch { /* gardé tel quel */ } }
  let dest: URL | null = null;
  try { dest = new URL(to); } catch { /* lien invalide */ }
  // Seules nos destinations sont acceptées : le relais ne doit pas pouvoir rediriger n'importe où.
  if (!dest || dest.protocol !== "https:" || !ALLOWED.test(dest.hostname)) return NextResponse.redirect(FALLBACK, 302);

  const rk = req.nextUrl.searchParams.get("rk") ?? "";
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "";
  const em = (req.nextUrl.searchParams.get("em") ?? "").trim().toLowerCase();
  const who = /^\d{1,20}$/.test(rk) ? { rk, em: null } : /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(em) ? { rk: null, em } : null;
  if (who && ip && !isBot(req.headers.get("user-agent"))) {
    after(() => declared(who.em, who.rk, null, ip, true).catch((e) => console.error("[radar] lien relais", (e as Error).message)));
  }
  return NextResponse.redirect(dest.href, 302);
}
