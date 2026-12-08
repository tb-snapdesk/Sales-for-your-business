import { NextRequest } from "next/server";
import { after } from "next/server";
import { getStore } from "@/lib/db";
import { identifyIp, isBot } from "@/lib/enrich";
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
    utmSource: url.searchParams.get("utm_source"),
    utmMedium: url.searchParams.get("utm_medium"),
    utmCampaign: url.searchParams.get("utm_campaign"),
    // Géolocalisation fournie gratuitement par Vercel (au niveau ville)
    city: req.headers.get("x-vercel-ip-city") ? decodeURIComponent(req.headers.get("x-vercel-ip-city")!) : null,
    country: req.headers.get("x-vercel-ip-country"),
    ts: new Date(),
  };

  // On répond tout de suite au navigateur ; l'identification se fait après la réponse.
  after(async () => {
    // IP impossible à identifier (registre injoignable, IP privée…) : la visite est quand même
    // enregistrée, sous "Non identifié" (masqué comme les FAI), pour que le suivi de l'installation reste juste.
    const identity = (await identifyIp(ip)) ?? {
      key: "non-identifie", name: "Non identifié", domain: null, network: null,
      country: null, isIsp: true, source: "aucune",
    };
    await getStore().recordHit(identity, hit);
  });

  return new Response(null, { status: 204, headers });
}
