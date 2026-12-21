import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db";
import { ALL_STAGE_IDS, type Stage } from "@/lib/types";

export const dynamic = "force-dynamic";

/**
 * Déplacer une carte du tableau : { key, stage } (stage null = retour au classement automatique).
 * Une entreprise identifiée déplacée dans « Déjà contactés » passe aussi au statut « Contacté »
 * dans le Radar (jamais dans HubSpot).
 * Colonne « ULTRA » : une carte n'y entre que par ce déplacement manuel, jamais par le classement automatique.
 */

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const key = typeof body.key === "string" ? body.key.slice(0, 200) : "";
  const stage = body.stage === null ? null : typeof body.stage === "string" && ALL_STAGE_IDS.includes(body.stage) ? (body.stage as Stage) : undefined;
  if (!key || stage === undefined) return NextResponse.json({ error: "Carte ou colonne invalide" }, { status: 400 });

  const store = getStore();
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
