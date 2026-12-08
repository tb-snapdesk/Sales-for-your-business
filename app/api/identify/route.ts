import { NextRequest } from "next/server";
import { after } from "next/server";
import { getStore, SHARED_IP_NETWORK } from "@/lib/db";
import { identifyIp, isBot } from "@/lib/enrich";
import { enrich, identityForLead } from "@/lib/identify";

/**
 * Formulaire du site (widget du tag) : le visiteur laisse volontairement son e-mail pour recevoir
 * les bureaux disponibles. On crée / complète sa fiche dans le Radar (jamais dans HubSpot),
 * et ses visites passées lui sont rattachées.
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

const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export async function POST(req: NextRequest) {
  const headers: Record<string, string> = { ...corsHeaders(req.headers.get("origin")), "content-type": "application/json" };
  if (headers["Access-Control-Allow-Origin"] === "null") return new Response(null, { status: 403, headers });
  if (isBot(req.headers.get("user-agent"))) return new Response(null, { status: 204, headers });

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return new Response(JSON.stringify({ error: "Requête invalide" }), { status: 400, headers });
  }
  // Champ piège invisible : rempli seulement par les robots.
  if (str(body.website)) return new Response(JSON.stringify({ ok: true }), { status: 200, headers });

  const email = str(body.email).toLowerCase();
  const name = str(body.name, 120);
  const phone = str(body.phone, 40);
  const company = str(body.company, 120);
  const need = str(body.need, 500);
  const page = str(body.u, 500);
  if (!EMAIL.test(email)) return new Response(JSON.stringify({ error: "E-mail invalide" }), { status: 400, headers });
  if (body.consent !== true) return new Response(JSON.stringify({ error: "Consentement requis" }), { status: 400, headers });

  const vid = str(body.vid, 64) || null;
  const hutk = str(body.hutk, 64) || null;
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;

  after(async () => {
    const store = getStore();
    const identity = await identityForLead(email, name, company);
    await store.ensureCompany(identity);

    const existing = await store.listContacts(identity.key);
    let contact = existing.find((c) => c.email.toLowerCase() === email);
    if (contact) {
      if ((phone && !contact.phone) || (name && contact.name === email)) {
        contact = (await store.updateContact(contact.id, { phone: contact.phone || phone, name: name || contact.name })) ?? contact;
      }
    } else {
      contact = await store.createContact(identity.key, {
        name: name || email, email, phone, jobtitle: "",
        notes: "Inscrit via le formulaire du site (bureaux disponibles).",
      });
    }
    await store.createActivity(identity.key, {
      type: "note", contactId: contact.id, dueAt: null, author: "Site web",
      body: [`Demande via le formulaire du site${page ? ` (page ${page})` : ""}.`, need && `Besoin : ${need}`, phone && `Tél. : ${phone}`]
        .filter(Boolean).join("\n"),
    });
    const found = await store.getCompany(identity.key);
    if (found?.company.status === "nouveau") await store.updateCompany(identity.key, { status: "a_contacter" });

    // Rattache la navigation passée : même navigateur, même cookie HubSpot, ou même IP fixe (pas 4G/5G).
    let fixedIp: string | null = null;
    if (ip) {
      const net = await identifyIp(ip).catch(() => null);
      fixedIp = net && !SHARED_IP_NETWORK.test(`${net.network ?? ""} ${net.name}`) ? ip : null;
    }
    await store.reattribute(identity.key, vid, hutk, fixedIp);
    if (await store.needsEnrichment(identity.key)) await enrich(identity);
  });

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
