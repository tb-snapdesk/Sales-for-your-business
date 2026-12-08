import { buildDigest, recipients } from "@/lib/digest";

export const dynamic = "force-dynamic";

/** Aperçu du récapitulatif (derrière le mot de passe du tableau de bord). */
export async function GET() {
  const d = await buildDigest();
  return new Response(`<!doctype html><meta charset="utf-8"><title>${d.subject}</title>
    <p style="font-family:sans-serif;color:#64748b">Objet : <b>${d.subject}</b> · destinataires : ${recipients().join(", ")}</p>${d.html}`,
    { headers: { "content-type": "text/html; charset=utf-8" } });
}
