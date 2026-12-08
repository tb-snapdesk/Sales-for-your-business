import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { getStore, SHARED_IP_NETWORK } from "@/lib/db";
import { identifyIp } from "@/lib/enrich";
import { enrich, personFromEmail } from "@/lib/identify";

export const dynamic = "force-dynamic";

/**
 * Webhook « clic » de Mailjet. Chaque clic dans un e-mail Mailjet donne l'e-mail du destinataire et
 * l'adresse IP d'où il a cliqué. Si c'est une box (pas la 4G, pas un serveur), le Radar retient que
 * cette IP est celle de cette personne / entreprise : ses visites du site, passées et futures,
 * apparaissent sous son nom. Mailjet → Radar uniquement, rien n'est écrit dans HubSpot.
 *
 * À configurer dans Mailjet (Paramètres du compte → Suivi des événements / Event tracking → Clic) :
 *   https://<radar>/api/mailjet?key=<MAILJET_WEBHOOK_KEY>
 */

type MjEvent = { event?: string; email?: string; ip?: string; url?: string; time?: number };

export async function POST(req: NextRequest) {
  const expected = process.env.MAILJET_WEBHOOK_KEY;
  if (!expected) return NextResponse.json({ error: "MAILJET_WEBHOOK_KEY non configurée" }, { status: 503 });
  if (req.nextUrl.searchParams.get("key") !== expected) return NextResponse.json({ error: "Clé invalide" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: true }); // Mailjet teste parfois l'URL avec un corps vide
  }
  const events = (Array.isArray(body) ? body : [body]) as MjEvent[];
  const clicks = events.filter((e) => e && e.event === "click" && typeof e.email === "string" && typeof e.ip === "string");

  after(async () => {
    for (const e of clicks.slice(0, 200)) {
      try {
        await learnFromClick(e.email!, e.ip!);
      } catch (err) {
        console.error("[radar] mailjet", (err as Error).message);
      }
    }
  });
  return NextResponse.json({ ok: true, clicks: clicks.length });
}

async function learnFromClick(email: string, ip: string) {
  const net = await identifyIp(ip);
  // Seulement une box : une IP d'entreprise est déjà reconnue par le registre, une IP de serveur est
  // souvent un antivirus de messagerie qui « clique » à la place du destinataire, la 4G est partagée.
  if (!net || !net.isIsp || SHARED_IP_NETWORK.test(`${net.network ?? ""} ${net.name}`)) return;
  const store = getStore();
  const { identity, contact } = await personFromEmail(email);
  await store.learnIp(ip, identity.key, "clic dans un e-mail Mailjet", contact.name);
  await store.reattributeIp(identity.key, ip, 3);
  if (await store.needsEnrichment(identity.key)) await enrich(identity);
}
