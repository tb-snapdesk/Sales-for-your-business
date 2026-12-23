import { NextResponse } from "next/server";
import { importConfigured, previewImport, runImport } from "@/lib/import-neon";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const page = (body: string) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><title>Récupérer l'historique Neon</title>
<body style="font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px">
<h1>Récupérer l'historique Neon</h1>${body}</body>`,
    { headers: { "content-type": "text/html; charset=utf-8" } },
  );

/** Page de contrôle : lignes dans chaque base et bouton de copie. */
export async function GET() {
  if (!importConfigured()) return page(`<p>Il faut DATABASE_URL (Neon) et SUPABASE_DATABASE_URL dans Vercel.</p>`);
  try {
    const p = await previewImport();
    const rows = Object.entries(p).map(([t, v]) => `<tr><td>${t}</td><td>${v.neon}</td><td>${v.supabase}</td></tr>`).join("");
    return page(`<p>Copie l'historique du Radar de Neon dans Supabase. Rien n'est effacé, ni dans Neon ni dans Supabase. Relancer ne crée pas de doublon.</p>
<p>La base d'adresses IP issue des sources publiques reste dans Neon : le Radar la lit là-bas.</p>
<table border="1" cellpadding="6" style="border-collapse:collapse"><tr><th>Table</th><th>Neon</th><th>Supabase</th></tr>${rows}</table>
<p><button id="go" style="font-size:16px;padding:8px 16px">Copier l'historique dans Supabase</button></p><pre id="out"></pre>
<script>go.onclick=async()=>{go.disabled=true;out.textContent="Copie en cours…";const r=await fetch(location.href,{method:"POST"});out.textContent=JSON.stringify(await r.json(),null,2);setTimeout(()=>location.reload(),4000)}</script>`);
  } catch (e) {
    return page(`<p>Erreur : ${(e as Error).message.replace(/</g, "&lt;")}</p>`);
  }
}

export async function POST() {
  if (!importConfigured()) return NextResponse.json({ error: "DATABASE_URL (Neon) ou SUPABASE_DATABASE_URL manquante." }, { status: 503 });
  try {
    return NextResponse.json({ ok: true, ajoutes: await runImport() });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
