import { NextRequest } from "next/server";
import { buildDigest, recipients, sendDigest } from "@/lib/digest";

export const dynamic = "force-dynamic";

/** Aperçu du récapitulatif (derrière le mot de passe du tableau de bord). */
export async function GET() {
  const d = await buildDigest();
  return new Response(`<!doctype html><meta charset="utf-8"><title>${d.subject}</title>
    <p style="font-family:sans-serif;color:#64748b">Objet : <b>${d.subject}</b> · destinataires : ${recipients().join(", ")}</p>${d.html}`,
    { headers: { "content-type": "text/html; charset=utf-8" } });
}

/** Envoi immédiat d'un essai (ne compte pas comme l'envoi du jour). */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const to = typeof body.to === "string" && body.to.includes("@") ? [body.to] : recipients();
  try {
    return Response.json({ sent: true, to, ...(await sendDigest(to)) });
  } catch (e) {
    return Response.json({ sent: false, error: (e as Error).message }, { status: 500 });
  }
}
