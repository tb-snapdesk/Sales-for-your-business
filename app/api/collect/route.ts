import { NextRequest } from "next/server";
import { after } from "next/server";
import { getStore, SHARED_IP_NETWORK } from "@/lib/db";
import { deviceOf, identifyIp, isBot, normalizeKey } from "@/lib/enrich";
import { enrich, personFromEmail, WEBMAIL } from "@/lib/identify";
import { hubspot } from "@/lib/hubspot-server";
import type { IpIdentity } from "@/lib/types";
import type { HsContact } from "@/lib/hubspot";
import type { Hit } from "@/lib/types";

/**
 * Point d'entrée du tag : reçoit une page vue, identifie l'organisation derrière
 * l'adresse IP, puis enregistre la visite. L'adresse IP elle-même n'est jamais stockée.
 */

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = !allowed.length || (origin && allowed.includes(origin));
  return {
    "Access-Control-Allow-Origin": ok ? origin || "*" : "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    Vary: "Origin",
  };
}

export function OPTIONS(req: NextRequest) {
  return new Response(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

const str = (v: unknown, max = 500): string => (typeof v === "string" ? v.slice(0, max) : "");
const opt = (v: unknown, max = 200): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  const headers = corsHeaders(origin);
  if (headers["Access-Control-Allow-Origin"] === "null") return new Response(null, { status: 403, headers });
  if (isBot(req.headers.get("user-agent"))) return new Response(null, { status: 204, headers });

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new Response(null, { status: 400, headers });
  }

  let ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip") || "";
  // En local, permet de tester avec une IP publique choisie (ex. ?ip= dans la page de démo).
  if (process.env.NODE_ENV !== "production" && typeof body.debugIp === "string") ip = body.debugIp;

  let url: URL;
  try {
    url = new URL(str(body.u, 2000));
  } catch {
    return new Response(null, { status: 400, headers });
  }

  const hit: Hit = {
    url: url.href.slice(0, 2000),
    path: url.pathname.slice(0, 500),
    title: str(body.t, 300),
    referrer: str(body.r, 1000),
    visitorId: opt(body.vid, 64),
    sessionId: opt(body.sid, 64),
    hubspotutk: opt(body.hutk, 64),
    gaClientId: opt(body.ga, 64),
    ip: ip || null,
    device: deviceOf(req.headers.get("user-agent")),
    utmSource: url.searchParams.get("utm_source"),
    utmMedium: url.searchParams.get("utm_medium"),
    utmCampaign: url.searchParams.get("utm_campaign"),
    // Géolocalisation fournie gratuitement par Vercel (au niveau ville)
    city: req.headers.get("x-vercel-ip-city") ? decodeURIComponent(req.headers.get("x-vercel-ip-city")!) : null,
    country: req.headers.get("x-vercel-ip-country"),
    ts: new Date(),
  };

  // Le visiteur s'est déclaré : e-mail saisi dans un formulaire du site (em), ou lien d'un e-mail
  // portant l'identifiant du contact HubSpot (rk). Aucune page vue n'est comptée ici.
  const em = opt(body.em, 200)?.trim().toLowerCase() ?? null;
  const rk = opt(body.rk, 20);
  if (em || rk) {
    after(() => declared(em, rk, hit.visitorId, ip).catch((e) => console.error("[radar] visiteur déclaré", (e as Error).message)));
    return new Response(null, { status: 204, headers });
  }

  // On répond tout de suite au navigateur ; l'identification se fait après la réponse.
  after(async () => {
    const store = getStore();
    // IP impossible à identifier (registre injoignable, IP privée…) : la visite est quand même
    // enregistrée, sous "Non identifié" (masqué comme les FAI), pour que le suivi de l'installation reste juste.
    let identity = await identifyIp(ip);
    // Box (pro ou perso) hors réseau mobile : son IP peut être apprise / reconnue.
    const learnable = !!ip && !!identity?.isIsp && !SHARED_IP_NETWORK.test(`${identity.network ?? ""} ${identity.name}`);
    // IP non identifiable (box, 4G, VPN…) mais visiteur déjà contact HubSpot (cookie accepté) :
    // on rattache la visite à l'entreprise de ce contact. HubSpot est seulement lu.
    let known: HsContact | null = null;
    if ((!identity || identity.isIsp) && hit.hubspotutk) {
      const found = await fromHubSpot(hit.hubspotutk);
      if (found) {
        identity = found.identity;
        known = found.contact;
      }
    }
    // IP déjà apprise (collègue reconnu, clic dans un e-mail Mailjet, IP nommée à la main).
    if ((!identity || identity.isIsp) && learnable) identity = (await store.companyForIp(ip)) ?? identity;
    // Navigateur déjà rattaché à une entreprise lors d'une visite précédente : on la garde.
    if ((!identity || identity.isIsp) && (hit.visitorId || hit.hubspotutk || hit.ip)) {
      // L'IP sert aussi, sauf sur les réseaux mobiles où elle est partagée par des milliers d'abonnés.
      const fixedIp = learnable ? hit.ip : null;
      identity = (await store.knownCompanyFor(hit.visitorId, hit.hubspotutk, fixedIp)) ?? identity;
    }
    identity ??= {
      key: "non-identifie", name: "Non identifié", domain: null, network: null,
      country: null, isIsp: true, source: "aucune",
    };
    await store.recordHit(identity, hit);
    // Visiteur reconnu : ses visites passées restées anonymes (sous un FAI) lui sont rattachées.
    if (!identity.isIsp) {
      await store.reattribute(identity.key, hit.visitorId, hit.hubspotutk, hit.ip);
    }
    // Personne reconnue par son cookie depuis une box : le Radar retient que cette IP est celle de son entreprise.
    if (!identity.isIsp && learnable && (known || (identity.source === "historique" && hit.visitorId))) {
      await store.learnIp(ip, identity.key, known ? "cookie HubSpot" : "navigateur déjà reconnu", known?.name ?? null);
    }
    // Le visiteur reconnu est ajouté aux contacts de la fiche dans le Radar (pas dans HubSpot).
    if (known) {
      const existing = await store.listContacts(identity.key);
      const email = (known.email || "").toLowerCase();
      if (!existing.some((c) => c.hubspotId === known!.id || (email && c.email.toLowerCase() === email))) {
        await store.createContact(identity.key, {
          name: known.name, jobtitle: known.jobtitle ?? "", email: known.email ?? "", phone: known.phone ?? "",
          hubspotId: known.id, notes: "Reconnu automatiquement lors d'une visite du site (cookie HubSpot).",
        });
      }
    }
    // Première visite d'une entreprise identifiée : on récupère de quoi la contacter.
    if (!identity.isIsp && (await store.needsEnrichment(identity.key))) await enrich(identity);
  });

  return new Response(null, { status: 204, headers });
}

const utkCache = new Map<string, { at: number; value: { identity: IpIdentity; contact: HsContact } | null }>();

/**
 * Visiteur dont le cookie hubspotutk correspond à un contact HubSpot (il a déjà rempli un formulaire
 * ou cliqué dans un e-mail) : on rattache la visite à son entreprise HubSpot, sinon au domaine de son
 * e-mail professionnel, sinon à la personne elle-même. HubSpot est seulement lu.
 */
async function fromHubSpot(utk: string) {
  const hit = utkCache.get(utk);
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.value;
  let value: { identity: IpIdentity; contact: HsContact } | null = null;
  try {
    const hs = hubspot();
    const contact = hs ? await hs.contactByUtk(utk) : null;
    if (hs && contact) {
      const company = await hs.companyByUtk(utk);
      const mailDomain = contact.email?.split("@")[1]?.toLowerCase() || null;
      const proDomain = mailDomain && !WEBMAIL.test(mailDomain) ? mailDomain : null;
      const base = { network: null, country: null, isIsp: false, source: "hubspot" };
      const identity: IpIdentity = company
        ? { ...base, key: normalizeKey(company.name), name: company.name, domain: company.domain }
        : proDomain
          ? { ...base, key: normalizeKey(proDomain), name: proDomain, domain: proDomain }
          : { ...base, key: `contact-${contact.id}`, name: contact.name, domain: null };
      value = { identity, contact };
    }
  } catch (e) {
    console.error("[radar] HubSpot (cookie)", (e as Error).message);
  }
  utkCache.set(utk, { at: Date.now(), value });
  return value;
}


/**
 * Visiteur déclaré : preuve directe. Ses visites passent sous son entreprise, il est ajouté aux contacts
 * du Radar, et si son IP est une box (pas la 4G, pas un réseau partagé) le Radar retient que c'est celle
 * de son entreprise : ses collègues seront reconnus sans rien remplir. HubSpot est seulement lu.
 */
async function declared(em: string | null, rk: string | null, visitorId: string | null, ip: string) {
  const viaLink = !em;
  let email = em;
  if (!email && rk) email = (await hubspot()?.emailOfContact(rk))?.toLowerCase() ?? null;
  if (!email || !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) return;
  const how = viaLink ? "lien d'un e-mail" : "formulaire du site";
  const store = getStore();
  const { identity, contact } = await personFromEmail(email);
  if (!contact.notes) {
    await store.updateContact(contact.id, { notes: viaLink ? "Reconnu par le lien d'un e-mail." : "E-mail déclaré dans un formulaire du site." });
  }
  await store.claimVisit(identity.key, visitorId, ip || null, how);
  // Adresse e-mail personnelle (Gmail…) : on connaît la personne, pas son entreprise ; son IP n'apprend rien.
  const pro = !WEBMAIL.test(email.split("@")[1]);
  const net = ip ? await identifyIp(ip) : null;
  if (pro && ip && net?.isIsp && !SHARED_IP_NETWORK.test(`${net.network ?? ""} ${net.name}`)) {
    await store.learnIp(ip, identity.key, how, contact.name); // marquée « partagée » si une autre société s'y déclare
    await store.reattributeIp(identity.key, ip, 7);
  }
  if (await store.needsEnrichment(identity.key)) await enrich(identity);
}
