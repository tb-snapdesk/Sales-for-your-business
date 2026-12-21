import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { ALL_STAGE_IDS, type Stage } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Déplacer une carte du tableau : { key, stage } (stage null = retour au classement automatique).
 * Une entreprise identifiée déplacée dans « Déjà contactés » passe aussi au statut « Contacté »
 * dans le Radar (jamais dans HubSpot).
 * Section « ULTRA » : y mettre ou en retirer une carte demande le code ULTRA (variable ULTRA_PASSWORD),
 * envoyé dans l'en-tête x-ultra-key. Sans cette variable, personne ne peut y toucher.
 */
function ultraOk(req: NextRequest): boolean {
  const expected = process.env.ULTRA_PASSWORD;
  const given = req.headers.get("x-ultra-key") ?? "";
  if (!expected || !given) return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const key = typeof body.key === "string" ? body.key.slice(0, 200) : "";
  const stage = body.stage === null ? null : typeof body.stage === "string" && ALL_STAGE_IDS.includes(body.stage) ? (body.stage as Stage) : undefined;
  if (!key || stage === undefined) return NextResponse.json({ error: "Carte ou colonne invalide" }, { status: 400 });

  const store = getStore();
  if (stage === "ultra" || (await store.getVisitorStage(key)) === "ultra") {
    if (!process.env.ULTRA_PASSWORD) return NextResponse.json({ error: "Section ULTRA pas encore activée (code ULTRA à créer dans Vercel)." }, { status: 403 });
    if (!ultraOk(req)) return NextResponse.json({ error: "Code ULTRA incorrect : seul son détenteur peut mettre ou retirer une carte de la section ULTRA.", ultra: true }, { status: 403 });
  }
  await store.setVisitorStage(key, stage);
  const companyId = typeof body.companyId === "string" ? body.companyId : "";
  if (stage === "contacte" && companyId) {
    const found = await store.getCompany(companyId);
    if (found && !found.company.isIsp && found.company.status === "nouveau") {
      await store.updateCompany(companyId, { status: "contacte" });
    }
  }
  return NextResponse.json({ ok: true });
}
